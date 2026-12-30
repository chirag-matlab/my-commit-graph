package com.chiragkachhela.commitgraph

import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.intellij.ide.util.PropertiesComponent
import com.intellij.openapi.Disposable
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.PathManager
import com.intellij.openapi.diagnostic.logger
import com.intellij.openapi.editor.Document
import com.intellij.openapi.editor.colors.EditorColorsListener
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.fileEditor.FileDocumentManagerListener
import com.intellij.openapi.project.Project
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.SystemInfo
import com.intellij.openapi.util.io.FileUtil
import com.intellij.openapi.util.io.NioFiles
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VfsUtilCore
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.vfs.VirtualFileManager
import com.intellij.openapi.vfs.VirtualFileVisitor
import com.intellij.openapi.vfs.newvfs.BulkFileListener
import com.intellij.openapi.vfs.newvfs.events.VFileEvent
import com.intellij.ui.jcef.JBCefBrowser
import com.intellij.ui.jcef.JBCefBrowserBase
import com.intellij.ui.jcef.JBCefJSQuery
import com.intellij.util.concurrency.AppExecutorUtil
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import javax.swing.JComponent

private const val ID = "com.chiragkachhela.my-commit-graph"
private const val MEMORY = "$ID.memory"
private val LOG = logger<Session>()

/**
 * One open graph. Two pages: "page" is what the user sees, and "host" runs the Git code of the extension and is never shown.
 * Only the host can use the IDE. The page can only send messages to the host, as in VS Code.
 */
class Session(private val project: Project, private val reveal: () -> Unit) : Disposable {
    private val temporary = Path.of(FileUtil.getTempDirectory())
    private val storage = Path.of(PathManager.getSystemPath(), "my-commit-graph", project.locationHash)
    private val ide = Ide(project)
    private val toHost = Outbox()
    private val toPage = Outbox()
    private val watched = ConcurrentHashMap<Int, String>()
    private val roots = ConcurrentHashMap<Int, LocalFileSystem.WatchRequest>()
    private val answers = ConcurrentHashMap<Int, CompletableFuture<Reply?>>()
    private val page = browser(::answerPage)
    private val host = browser(::answerHost)
    private val pageSends = sender(page, ::heardPage)
    private val hostSends = sender(host, ::heardHost)
    @Volatile private var html = ""
    @Volatile private var isShown = true
    val component: JComponent get() = page.component
    val focusTarget: JComponent get() = page.cefBrowser.uiComponent as? JComponent ?: page.component

    init {
        val app = ApplicationManager.getApplication().messageBus.connect(this)
        app.subscribe(EditorColorsManager.TOPIC, EditorColorsListener { recolor() })
        app.subscribe(FileDocumentManagerListener.TOPIC, object : FileDocumentManagerListener {
            override fun beforeDocumentSaving(document: Document) = tellHost("saved")
        })
        app.subscribe(VirtualFileManager.VFS_CHANGES, object : BulkFileListener {
            override fun after(events: List<VFileEvent>) = events.forEach { noticed(it.path) }
        })
        // The IDE looks for changes made by other programs only when its window becomes active.
        val looking = AppExecutorUtil.getAppScheduledExecutorService().scheduleWithFixedDelay({ if (isShown) look() }, LOOK_SECONDS, LOOK_SECONDS, TimeUnit.SECONDS)
        Disposer.register(this) { looking.cancel(false) }
        host.cefBrowser.createImmediately()
        host.loadURL("$ORIGIN/host.html")
    }

    private fun browser(answer: (String) -> CompletableFuture<Reply?>): JBCefBrowser {
        val browser = JBCefBrowser.createBuilder().build()
        Disposer.register(this, browser)
        browser.setProperty(JBCefBrowserBase.Properties.NO_CONTEXT_MENU, true)
        browser.jbCefClient.addRequestHandler(Pages(answer), browser.cefBrowser)
        return browser
    }

    /** A script that gives a page tellIde(text). */
    private fun sender(browser: JBCefBrowser, heard: (String) -> Unit): ByteArray {
        val query = JBCefJSQuery.create(browser as JBCefBrowserBase)
        Disposer.register(this, query)
        query.addHandler { heard(it); null }
        return "window.tellIde = (text) => { ${query.inject("text")} };\n".toByteArray()
    }

    fun shown(isShown: Boolean) {
        this.isShown = isShown
        tellHost("shown", "isShown" to isShown)
    }

    private fun recolor() {
        toPage.add(toJson(mapOf("type" to "theme", "isDark" to Theme.isDark)).toString())
        tellHost("colors", "isDark" to Theme.isDark)
    }

    private fun tellHost(type: String, vararg data: Pair<String, Any?>) = toHost.add(toJson(mapOf("type" to type, *data)).toString())

    // The page

    private fun answerPage(path: String): CompletableFuture<Reply?> = when (path) {
        "/next" -> toPage.next()
        "/theme.css" -> done { Reply("text/css", Theme.css()) }
        "/page.html" -> done { Reply("text/html", html) }
        "/page.js" -> done { Reply("text/javascript", pageSends + file("page.js")!!.body) }
        else -> done { file("media/${path.substringAfterLast('/')}") }
    }

    private fun heardPage(text: String) {
        val message = JsonParser.parseString(text).asJsonObject
        val pass = { tellHost("message", "message" to message) }
        if (message.get("type")?.asString != "action") return pass()
        // Git reads files, so it must see what was typed.
        ApplicationManager.getApplication().invokeLater {
            FileDocumentManager.getInstance().saveAllDocuments()
            pass()
        }
    }

    // The host

    private fun answerHost(path: String): CompletableFuture<Reply?> = when {
        path == "/next" -> toHost.next()
        path == "/host.html" -> done { Reply("text/html", "<!DOCTYPE html><meta charset=\"UTF-8\"><script src=\"/bridge.js\"></script><script type=\"module\" src=\"/start.js\"></script>") }
        path == "/bridge.js" -> done { Reply("text/javascript", hostSends) }
        path.startsWith("/answer/") -> path.removePrefix("/answer/").toInt().let { id -> answerTo(id).also { it.whenComplete { _, _ -> answers.remove(id) } } }
        path.startsWith("/src/") -> done { file("src/${path.substringAfterLast('/')}") }
        else -> done { file(path.substringAfterLast('/')) }
    }

    /** The page can ask for the answer before its question is here. */
    private fun answerTo(id: Int) = answers.computeIfAbsent(id) { CompletableFuture() }

    private fun heardHost(text: String) {
        val question = JsonParser.parseString(text).asJsonObject
        val answer = answerTo(question.get("id").asInt)
        val data = question.getAsJsonObject("data")
        val name = question.text("name")
        if (name == "git") git(data, answer) else call(name, data).thenAccept(answer::complete)
    }

    private fun file(name: String): Reply? {
        val type = when (name.substringAfterLast('.')) { "js" -> "text/javascript"; "css" -> "text/css"; else -> return null }
        return Session::class.java.getResourceAsStream("/graph/$name")?.use { Reply(type, it.readBytes()) }
    }

    private fun json(value: Any?) = Reply("application/json", toJson(mapOf("value" to value)).toString())
    private fun failed(error: Throwable) = Reply("application/json", toJson(mapOf("error" to (error.message ?: error.toString()))).toString())

    private fun done(work: () -> Reply?): CompletableFuture<Reply?> = CompletableFuture.supplyAsync(work, AppExecutorUtil.getAppExecutorService())
        .whenComplete { _, error -> if (error != null) LOG.warn(error) }

    /** Cancelling the answer stops Git. */
    private fun git(data: JsonObject, answer: CompletableFuture<Reply?>) {
        AppExecutorUtil.getAppExecutorService().execute {
            try {
                val result = Git.run(
                    data.text("cwd"), data.getAsJsonArray("args").map { it.asString },
                    data.getAsJsonObject("env").entrySet().associate { it.key to it.value.asString }, data.get("input")?.asString,
                ) { process -> answer.whenComplete { _, _ -> if (answer.isCancelled) process.destroy() } }
                answer.complete(json(mapOf("code" to result.code, "out" to result.out, "err" to result.err)))
            } catch (error: Exception) {
                answer.complete(failed(error))
            }
        }
    }

    private fun call(name: String, data: JsonObject): CompletableFuture<Reply?> =
        CompletableFuture.supplyAsync({ handle(name, data) }, AppExecutorUtil.getAppExecutorService())
            .thenCompose { if (it is CompletableFuture<*>) it.thenApply { value -> value } else CompletableFuture.completedFuture(it) }
            .handle { value, error -> if (error == null) json(value) else failed(error.cause ?: error) }

    private fun JsonObject.text(name: String): String = get(name).asString
    private fun JsonObject.isOn(name: String) = get(name).asBoolean

    /** The answer, or a future of it when the user has to choose first. */
    private fun handle(name: String, data: JsonObject): Any? = when (name) {
        "start" -> mapOf(
            "version" to Session::class.java.getResource("/graph/version.txt")!!.readText(),
            "folders" to listOfNotNull(project.basePath?.let { Path.of(it).toString() }),
            "isDark" to Theme.isDark, "isShown" to true, "isWindows" to SystemInfo.isWindows,
            "tmp" to temporary.toString(), "storage" to storage.toString(),
            "everywhere" to memory(PropertiesComponent.getInstance()), "here" to memory(PropertiesComponent.getInstance(project)),
        )
        "remember" -> (if (data.text("place") == "here") PropertiesComponent.getInstance(project) else PropertiesComponent.getInstance())
            .setValue(MEMORY, data.getAsJsonObject("values").toString())
        "html" -> { html = data.text("text"); page.loadURL("$ORIGIN/page.html") }
        "post" -> {
            toPage.add(data.toString())
            // An action can change files that are open in the editor.
            if (data.get("type")?.asString == "done" && data.get("request")?.asString == "action") VirtualFileManager.getInstance().asyncRefresh(null)
            null
        }
        "file" -> file(data.text("name"), Path.of(data.text("path")), data.getAsJsonArray("rest").map { it.asString })
        "watch" -> watch(data.get("id").asInt, data.text("path"))
        "unwatch" -> { watched.remove(data.get("id").asInt); roots.remove(data.get("id").asInt)?.let { LocalFileSystem.getInstance().removeWatchedRoot(it) } }
        "message" -> ide.message(data.text("kind"), data.text("text"), data.text("detail"), data.isOn("isModal"), data.getAsJsonArray("buttons").map { it.asString })
        "input" -> ide.input(data.text("prompt"))
        "choose" -> ide.choose(data.text("title"), data.text("hint"), data.isOn("isMany"), data.getAsJsonArray("rows").mapIndexed { i, row ->
            row.asJsonObject.run { Ide.Row(i, text("label"), text("description"), isOn("picked")) }
        })
        "copy" -> ide.copy(data.text("text"))
        "open" -> ide.open(data.text("path"))
        "openFolder" -> ide.openFolder(data.text("path"))
        "diff" -> ide.diff(data.text("title"), side(data.getAsJsonObject("before")), side(data.getAsJsonObject("after")))
        "commitWindow" -> ide.commitWindow()
        "reveal" -> ApplicationManager.getApplication().invokeLater(reveal)
        "failed" -> LOG.error("The graph could not start: ${data.text("text")}")
        else -> throw IllegalArgumentException("Unknown call: $name")
    }

    private fun side(data: JsonObject) = Ide.Side(data.text("path"), data.get("text")?.asString)
    private fun memory(place: PropertiesComponent) = place.getValue(MEMORY)?.let { JsonParser.parseString(it) } ?: JsonObject()

    // Files

    private fun file(name: String, path: Path, rest: List<String>): Any? = when (name) {
        "access", "stat" -> if (Files.exists(path)) describe(path) else throw IllegalStateException("$path does not exist.")
        "readFile" -> Files.readAllBytes(path).decodeToString()
        "realpath" -> path.toRealPath().toString()
        "readdir" -> Files.newDirectoryStream(path).use { found -> found.map { describe(it) } }
        "mkdtemp" -> Files.createTempDirectory(own(path).parent, path.fileName.toString()).toString()
        "mkdir" -> { Files.createDirectories(own(path)); null }
        "writeFile" -> { Files.writeString(own(path), rest[0]); null }
        "rename" -> { Files.move(own(path), own(Path.of(rest[0])), StandardCopyOption.REPLACE_EXISTING); null }
        "rm" -> { NioFiles.deleteRecursively(own(path)); null }
        else -> throw IllegalArgumentException("Unknown file call: $name")
    }

    private fun describe(path: Path) = mapOf("name" to path.fileName?.toString().orEmpty(), "type" to if (Files.isDirectory(path)) "folder" else "file")

    /** Only our own files are ever written or deleted here. Git does the rest. */
    private fun own(path: Path): Path {
        val real = path.toAbsolutePath().normalize()
        val isOurs = real.startsWith(storage) || (real.parent == temporary && real.fileName.toString().startsWith("commit-graph-pick-"))
        if (!isOurs) throw IllegalArgumentException("$path is not a file of My Commit Graph.")
        return real
    }

    /** The IDE only reports changes in folders it has looked into. */
    private fun watch(id: Int, folder: String) {
        val files = LocalFileSystem.getInstance()
        files.addRootToWatch(folder, true)?.let { roots[id] = it }
        watched[id] = folder.replace('\\', '/').trimEnd('/')
        val root = files.refreshAndFindFileByNioFile(Path.of(folder)) ?: return
        root.children
        root.findChild("refs")?.let { VfsUtilCore.visitChildrenRecursively(it, object : VirtualFileVisitor<Unit>() {
            override fun visitFile(file: VirtualFile) = true.also { file.children }
        }) }
    }

    private fun look() {
        val files = LocalFileSystem.getInstance()
        files.refreshFiles(watched.values.mapNotNull { files.findFileByPath(it) }, true, true, null)
    }

    private fun noticed(path: String) {
        for ((id, folder) in watched) {
            val inside = path.removePrefix("$folder/")
            if (inside != path && (inside in WATCHED || inside.startsWith("refs/"))) tellHost("watched", "id" to id, "path" to path)
        }
    }

    override fun dispose() = roots.values.forEach { LocalFileSystem.getInstance().removeWatchedRoot(it) }

    private companion object {
        const val LOOK_SECONDS = 2L
        val WATCHED = setOf("HEAD", "CHERRY_PICK_HEAD", "index", "packed-refs")
    }
}
