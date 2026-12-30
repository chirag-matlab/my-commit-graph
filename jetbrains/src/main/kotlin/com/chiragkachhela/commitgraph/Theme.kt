package com.chiragkachhela.commitgraph

import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.vcs.FileStatus
import com.intellij.ui.ColorUtil
import com.intellij.ui.JBColor
import com.intellij.ui.scale.JBUIScale
import com.intellij.util.ui.JBFont
import com.intellij.util.ui.JBUI
import com.intellij.util.ui.UIUtil
import java.awt.Color

/** The colors of the IDE's theme, under the names that media/tokens.css reads. */
object Theme {
    val isDark get() = ColorUtil.isDark(EditorColorsManager.getInstance().globalScheme.defaultBackground)

    fun css(): String {
        val scheme = EditorColorsManager.getInstance().globalScheme
        val page = scheme.defaultBackground
        val ink = UIUtil.getLabelForeground()
        // The IDE's own border and help text are too faint on the background of an editor.
        val line = ColorUtil.mix(page, ink, .16)
        val quiet = ColorUtil.mix(page, ink, .62)
        val popup = JBUI.CurrentTheme.Popup.BACKGROUND
        val chosen = UIUtil.getListSelectionBackground(true)
        val chosenInk = UIUtil.getListSelectionForeground(true)
        val button = JBUI.CurrentTheme.Button.defaultButtonColorStart()
        val colors = mapOf(
            "editor-background" to page, "foreground" to ink, "descriptionForeground" to quiet,
            "panel-border" to line, "focusBorder" to JBUI.CurrentTheme.Focus.focusColor(),
            "list-inactiveSelectionBackground" to UIUtil.getListSelectionBackground(false),
            "list-activeSelectionBackground" to chosen, "list-activeSelectionForeground" to chosenInk,
            "list-hoverBackground" to JBUI.CurrentTheme.List.Hover.background(true),
            "button-background" to button, "button-foreground" to JBColor.namedColor("Button.default.foreground", Color.WHITE),
            "menu-background" to popup, "menu-foreground" to ink, "menu-selectionBackground" to chosen, "menu-selectionForeground" to chosenInk, "menu-border" to line,
            "editorWidget-background" to popup, "editorHoverWidget-background" to popup, "editorHoverWidget-border" to line,
            "input-background" to UIUtil.getTextFieldBackground(), "input-foreground" to UIUtil.getTextFieldForeground(), "input-placeholderForeground" to quiet,
            "dropdown-background" to UIUtil.getTextFieldBackground(), "dropdown-foreground" to UIUtil.getTextFieldForeground(),
            "badge-background" to JBColor.namedColor("Counter.background", JBColor(0xCCCCCC, 0x616161)), "badge-foreground" to JBColor.namedColor("Counter.foreground", JBColor(0x3B3B3B, 0xF8F8F8)),
            "textLink-foreground" to JBUI.CurrentTheme.Link.Foreground.ENABLED, "errorForeground" to UIUtil.getErrorForeground(),
            "gitDecoration-addedResourceForeground" to FileStatus.ADDED.color, "gitDecoration-modifiedResourceForeground" to FileStatus.MODIFIED.color,
        )
        val values = colors.filterValues { it != null }.map { (name, color) -> "--vscode-$name: ${hex(color!!)};" } + listOf(
            "--vscode-font-family: \"${JBFont.label().family}\", sans-serif;", "--vscode-font-size: ${unscaled(JBFont.label().size)}px;",
            "--vscode-editor-font-family: \"${scheme.editorFontName}\", monospace;", "--vscode-editor-font-size: ${scheme.editorFontSize}px;",
        )
        return ":root { color-scheme: ${if (isDark) "dark" else "light"}; ${values.joinToString(" ")} }"
    }

    private fun hex(color: Color) = "#${ColorUtil.toHex(color, true)}"

    /** The browser scales with the screen by itself. */
    private fun unscaled(size: Int) = Math.round(size / JBUIScale.scale(1f))
}
