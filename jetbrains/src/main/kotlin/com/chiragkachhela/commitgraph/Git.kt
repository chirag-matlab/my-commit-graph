package com.chiragkachhela.commitgraph

import com.intellij.execution.configurations.GeneralCommandLine
import com.intellij.openapi.util.SystemInfo
import com.intellij.util.EnvironmentUtil
import com.intellij.util.concurrency.AppExecutorUtil
import java.io.File
import java.io.IOException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

class GitResult(val code: Int, val out: String, val err: String)

object Git {
    /**
     * On a Mac, /usr/bin/git is a launcher that looks up the real Git on every call, which takes far longer
     * than most commands. Look it up once.
     */
    private val program: String by lazy {
        val found = onPath(if (SystemInfo.isWindows) "git.exe" else "git") ?: "git"
        if (SystemInfo.isMac && (found == "/usr/bin/git" || found == "git")) realGit() ?: found else found
    }

    /** The PATH of the user's shell. An IDE started from the Dock has a shorter one of its own. */
    private fun onPath(name: String) = EnvironmentUtil.getValue("PATH").orEmpty().split(File.pathSeparator)
        .filter { it.isNotEmpty() }.map { File(it, name) }.firstOrNull { it.isFile && it.canExecute() }?.path

    private fun realGit(): String? = try {
        val process = ProcessBuilder("/usr/bin/xcrun", "--find", "git").redirectErrorStream(true).start()
        val path = process.inputStream.bufferedReader().readText().trim()
        path.takeIf { process.waitFor(10, TimeUnit.SECONDS) && process.exitValue() == 0 && File(it).canExecute() }
    } catch (_: IOException) {
        null
    }

    /** onStart gets the process, so that it can be stopped. */
    fun run(folder: String, args: List<String>, env: Map<String, String>, input: String?, onStart: (Process) -> Unit): GitResult {
        if (!File(folder).isDirectory) throw IOException("spawn git ENOENT")
        val process = try {
            GeneralCommandLine(listOf(program) + args).withWorkDirectory(folder).withEnvironment(env)
                .withParentEnvironmentType(GeneralCommandLine.ParentEnvironmentType.CONSOLE).createProcess()
        } catch (error: Exception) {
            throw IOException("spawn git ENOENT", error) // src/errors.js knows these words
        }
        onStart(process)
        val pool = AppExecutorUtil.getAppExecutorService()
        val err = CompletableFuture.supplyAsync({ process.errorStream.readBytes().decodeToString() }, pool)
        pool.execute {
            // Git can stop before it reads everything. Its exit code tells why.
            try { process.outputStream.use { if (input != null) it.write(input.toByteArray()) } } catch (_: IOException) {}
        }
        val out = process.inputStream.readBytes().decodeToString()
        return GitResult(process.waitFor(), out, err.get())
    }
}
