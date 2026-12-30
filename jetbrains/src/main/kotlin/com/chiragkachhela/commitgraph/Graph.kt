package com.chiragkachhela.commitgraph

import com.intellij.ide.impl.isTrusted
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.fileEditor.FileEditor
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.FileEditorPolicy
import com.intellij.openapi.fileEditor.FileEditorProvider
import com.intellij.openapi.fileEditor.FileEditorState
import com.intellij.openapi.fileTypes.FileType
import com.intellij.openapi.project.DumbAware
import com.intellij.openapi.project.DumbAwareAction
import com.intellij.openapi.project.Project
import com.intellij.openapi.ui.Messages
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.IconLoader
import com.intellij.openapi.util.Key
import com.intellij.openapi.util.UserDataHolderBase
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.testFramework.LightVirtualFile
import com.intellij.ui.jcef.JBCefApp
import java.beans.PropertyChangeListener

private const val NAME = "My Commit Graph"

/** The tab. It is not a real file, so nothing is left behind. */
class GraphFile : LightVirtualFile(NAME, GraphType, "") {
    init { isWritable = false }
}

object GraphType : FileType {
    override fun getName() = NAME
    override fun getDescription() = NAME
    override fun getDefaultExtension() = ""
    override fun getIcon() = IconLoader.getIcon("/icons/graph.svg", GraphType::class.java)
    override fun isBinary() = true
    override fun isReadOnly() = true
}

private val FILE = Key.create<GraphFile>("com.chiragkachhela.my-commit-graph.file")

class OpenGraph : DumbAwareAction() {
    override fun getActionUpdateThread() = ActionUpdateThread.BGT
    override fun update(event: AnActionEvent) { event.presentation.isEnabledAndVisible = event.project != null }

    override fun actionPerformed(event: AnActionEvent) {
        val project = event.project ?: return
        // Git can run commands set in a repository's config.
        if (!project.isTrusted()) return Messages.showInfoMessage(project, "Trust this project first. Git can run commands that are set in a repository.", NAME)
        if (!JBCefApp.isSupported()) return Messages.showErrorDialog(project, "This IDE runs without its built-in browser, which the graph needs.", NAME)
        val file = project.getUserData(FILE) ?: GraphFile().also { project.putUserData(FILE, it) }
        FileEditorManager.getInstance(project).openFile(file, true)
    }
}

class GraphEditorProvider : FileEditorProvider, DumbAware {
    override fun accept(project: Project, file: VirtualFile) = file is GraphFile
    override fun createEditor(project: Project, file: VirtualFile): FileEditor = GraphEditor(project, file)
    override fun getEditorTypeId() = "my-commit-graph"
    override fun getPolicy() = FileEditorPolicy.HIDE_DEFAULT_EDITOR
}

private class GraphEditor(project: Project, private val file: VirtualFile) : UserDataHolderBase(), FileEditor {
    private val session = Session(project) { FileEditorManager.getInstance(project).openFile(file, true) }.also { Disposer.register(this, it) }

    override fun getComponent() = session.component
    override fun getPreferredFocusedComponent() = session.focusTarget
    override fun getName() = NAME
    override fun getFile() = file
    override fun selectNotify() = session.shown(true)
    override fun deselectNotify() = session.shown(false)
    override fun setState(state: FileEditorState) {}
    override fun isModified() = false
    override fun isValid() = true
    override fun addPropertyChangeListener(listener: PropertyChangeListener) {}
    override fun removePropertyChangeListener(listener: PropertyChangeListener) {}
    override fun dispose() {}
}
