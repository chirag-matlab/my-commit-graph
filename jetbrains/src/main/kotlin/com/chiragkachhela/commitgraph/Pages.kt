package com.chiragkachhela.commitgraph

import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.callback.CefCallback
import org.cef.handler.CefRequestHandlerAdapter
import org.cef.handler.CefResourceHandler
import org.cef.handler.CefResourceHandlerAdapter
import org.cef.handler.CefResourceRequestHandler
import org.cef.handler.CefResourceRequestHandlerAdapter
import org.cef.misc.BoolRef
import org.cef.misc.IntRef
import org.cef.misc.StringRef
import org.cef.network.CefRequest
import org.cef.network.CefResponse
import java.util.concurrent.CompletableFuture

const val ORIGIN = "https://my-commit-graph"

class Reply(val type: String, val body: ByteArray) {
    constructor(type: String, text: String) : this(type, text.toByteArray())
}

/**
 * Answers every address a page asks for. Nothing is loaded from the internet. A null reply is "not found".
 * Requests cannot carry data: reading it breaks the browser of the IDE. Pages send with tellIde(text), see Session.kt.
 */
class Pages(private val answer: (path: String) -> CompletableFuture<Reply?>) : CefRequestHandlerAdapter() {
    /** A page never leaves its own address. */
    override fun onBeforeBrowse(browser: CefBrowser?, frame: CefFrame?, request: CefRequest, userGesture: Boolean, isRedirect: Boolean) =
        !request.url.startsWith("$ORIGIN/")

    override fun getResourceRequestHandler(
        browser: CefBrowser?, frame: CefFrame?, request: CefRequest?, isNavigation: Boolean, isDownload: Boolean, initiator: String?, disableDefault: BoolRef?,
    ): CefResourceRequestHandler = object : CefResourceRequestHandlerAdapter() {
        override fun getResourceHandler(browser: CefBrowser?, frame: CefFrame?, request: CefRequest?): CefResourceHandler = Handler()
    }

    /** The adapter, because newer IDEs added methods that a handler must have. */
    private inner class Handler : CefResourceHandlerAdapter() {
        private var pending: CompletableFuture<Reply?>? = null
        private var reply: Reply? = null
        private var sent = 0

        override fun processRequest(request: CefRequest, callback: CefCallback): Boolean {
            if (!request.url.startsWith("$ORIGIN/")) return false
            val path = request.url.removePrefix(ORIGIN).substringBefore('?')
            pending = answer(path).also {
                it.whenComplete { result, _ ->
                    reply = result
                    callback.Continue()
                }
            }
            return true
        }

        override fun getResponseHeaders(response: CefResponse, length: IntRef, redirect: StringRef?) {
            response.status = if (reply == null) 404 else 200
            response.mimeType = reply?.type ?: "text/plain"
            response.setHeaderByName("Cache-Control", "no-store", true)
            length.set(reply?.body?.size ?: 0)
        }

        override fun readResponse(out: ByteArray, wanted: Int, read: IntRef, callback: CefCallback?): Boolean {
            val body = reply?.body
            if (body == null || sent >= body.size) {
                read.set(0)
                return false
            }
            val count = minOf(wanted, body.size - sent)
            body.copyInto(out, 0, sent, sent + count)
            sent += count
            read.set(count)
            return true
        }

        /** The page stopped waiting, for example because a newer search replaced this one. */
        override fun cancel() {
            pending?.cancel(true)
        }
    }
}

/** What waits to be fetched by a page. The page asks again after every answer. */
class Outbox {
    private val waiting = mutableListOf<String>()
    private var asked: CompletableFuture<Reply?>? = null

    @Synchronized
    fun add(json: String) {
        waiting += json
        send()
    }

    @Synchronized
    fun next(): CompletableFuture<Reply?> = CompletableFuture<Reply?>().also {
        asked = it
        send()
    }

    private fun send() {
        val request = asked?.takeUnless { it.isDone } ?: return
        if (waiting.isEmpty()) return
        val body = waiting.joinToString(",", "[", "]")
        waiting.clear()
        asked = null
        request.complete(Reply("application/json", body))
    }
}
