package com.example.browser

import java.net.URI
import java.util.Locale

object DaisyBrowserUrl {
    fun normalize(input: String): String? {
        val raw = input.trim()
        if (raw.isEmpty()) return null
        val candidate = if (raw.contains("://")) raw else "https://$raw"
        val uri = runCatching { URI(candidate) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme != "http" && scheme != "https") return null
        if (uri.host.isNullOrBlank() || uri.rawUserInfo != null) return null
        return runCatching { uri.toASCIIString() }.getOrNull()
    }
}
