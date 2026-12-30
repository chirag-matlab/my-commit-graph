package com.chiragkachhela.commitgraph

import com.google.gson.JsonArray
import com.google.gson.JsonNull
import com.google.gson.JsonObject
import com.google.gson.JsonPrimitive
import com.intellij.diff.DiffContentFactory
import com.intellij.diff.DiffManager
import com.intellij.diff.contents.DiffContent
import com.intellij.diff.requests.SimpleDiffRequest
import com.intellij.ide.impl.ProjectUtil
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.fileTypes.FileTypeManager
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.DialogWrapper
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.ui.popup.JBPopupFactory
import com.intellij.openapi.ui.popup.JBPopupListener
import com.intellij.openapi.ui.popup.LightweightWindowEvent
import com.intellij.openapi.util.text.StringUtil
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.ui.CheckBoxList
import com.intellij.ui.ColoredListCellRenderer
import com.intellij.ui.SimpleTextAttributes
import com.intellij.ui.components.JBScrollPane
import java.awt.datatransfer.StringSelection
import java.nio.file.Path
import java.util.concurrent.CompletableFuture
import javax.swing.JComponent
import javax.swing.JList

private const val NAME = "My Commit Graph"

/** The dialogs and editors that graph/vscode.js asks for. An answer of null means the user closed it. */
class Ide(private val project: Project) {
    private fun onScreen(work: () -> Unit) = ApplicationManager.getApplication().invokeLater(work) { project.isDisposed }

    private fun <T> asking(work: (CompletableFuture<T?>) -> Unit) = CompletableFuture<T?>().also { answer ->
        onScreen { try { work(answer) } catch (error: Throwable) { answer.completeExceptionally(error) } }
    }

    fun message(kind: String, text: String, detail: String, isModal: Boolean, buttons: List<String>) = asking<Any> { answer ->
        if (isModal) {
            val choice = Messages.showDialog(project, listOf(text, detail).filter { it.isNotEmpty() }.joinToString("\n\n"), NAME, (buttons + "Cancel").toTypedArray(), 0, Messages.getWarningIcon())
            answer.complete(buttons.getOrNull(choice))
        } else {
            val type = when (kind) { "error" -> NotificationType.ERROR; "warning" -> NotificationType.WARNING; else -> NotificationType.INFORMATION }
            val note = NotificationGroupManager.getInstance().getNotificationGroup(NAME).createNotification(StringUtil.escapeXmlEntities(text), type)
            for (button in buttons) note.addAction(NotificationAction.createSimpleExpiring(button) { answer.complete(button) })
            note.whenExpired { answer.complete(null) }
            note.notify(project)
        }
    }

    fun input(prompt: String) = asking<Any> { it.complete(Messages.showInputDialog(project, prompt, NAME, null)) }

    class Row(val index: Int, val label: String, val description: String, val picked: Boolean)

    /** The positions of the chosen rows. */
    fun choose(title: String, hint: String, isMany: Boolean, rows: List<Row>) = asking<Any> { answer ->
        if (isMany) return@asking run { answer.complete(ManyDialog(project, title, hint, rows).ask()) }
        JBPopupFactory.getInstance().createPopupChooserBuilder(rows).setTitle(title)
            .setRenderer(object : ColoredListCellRenderer<Row>() {
                override fun customizeCellRenderer(list: JList<out Row>, row: Row, index: Int, selected: Boolean, hasFocus: Boolean) {
                    append(row.label)
                    if (row.description.isNotEmpty()) append("  ${row.description}", SimpleTextAttributes.GRAYED_ATTRIBUTES)
                }
            })
            .setNamerForFiltering { it.label }
            .setItemChosenCallback { answer.complete(listOf(it.index)) }
            .addListener(object : JBPopupListener {
                override fun onClosed(event: LightweightWindowEvent) { if (!event.isOk) answer.complete(null) }
            })
            .createPopup().showCenteredInCurrentWindow(project)
    }

    private class ManyDialog(project: Project, title: String, private val hint: String, private val rows: List<Row>) : DialogWrapper(project) {
        private val list = CheckBoxList<Row>()

        init {
            this.title = title
            for (row in rows) list.addItem(row, "${row.label}  (${row.description})", row.picked)
            init()
        }

        override fun createCenterPanel(): JComponent = JBScrollPane(list)
        override fun createNorthPanel() = com.intellij.ui.components.JBLabel(hint)
        fun ask() = if (showAndGet()) rows.filter { list.isItemSelected(it) }.map { it.index } else null
    }

    fun copy(text: String) = CopyPasteManager.getInstance().setContents(StringSelection(text))

    private fun find(path: String): VirtualFile =
        LocalFileSystem.getInstance().refreshAndFindFileByNioFile(Path.of(path)) ?: throw IllegalStateException("$path is not in your folder now.")

    fun open(path: String) {
        val file = find(path)
        onScreen { OpenFileDescriptor(project, file).navigate(true) }
    }

    fun openFolder(path: String) = onScreen { ProjectUtil.openOrImport(Path.of(path), project, true) }

    /** text is null for the file on disk. */
    class Side(val path: String, val text: String?)

    fun diff(title: String, before: Side, after: Side) {
        val files = listOf(before, after).map { if (it.text == null) find(it.path) else null }
        onScreen {
            val factory = DiffContentFactory.getInstance()
            val (left, right) = listOf(before, after).mapIndexed<Side, DiffContent> { i, side ->
                files[i]?.let { factory.create(project, it) }
                    ?: factory.create(project, side.text!!, FileTypeManager.getInstance().getFileTypeByFileName(Path.of(side.path).fileName.toString()))
            }
            DiffManager.getInstance().showDiff(project, SimpleDiffRequest(title, left, right, "Before", if (after.text == null) "Your file" else "After"))
        }
    }

    fun commitWindow() = onScreen {
        val windows = ToolWindowManager.getInstance(project)
        (windows.getToolWindow("Commit") ?: windows.getToolWindow("Version Control"))?.activate(null)
    }
}

fun toJson(value: Any?): com.google.gson.JsonElement = when (value) {
    null, is Unit -> JsonNull.INSTANCE
    is String -> JsonPrimitive(value)
    is Number -> JsonPrimitive(value)
    is Boolean -> JsonPrimitive(value)
    is List<*> -> JsonArray().also { array -> value.forEach { array.add(toJson(it)) } }
    is Map<*, *> -> JsonObject().also { json -> value.forEach { (key, item) -> json.add(key as String, toJson(item)) } }
    is com.google.gson.JsonElement -> value
    else -> throw IllegalArgumentException("Cannot send a ${value.javaClass}")
}
