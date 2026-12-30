package com.example.browser

import java.net.URI
import java.util.Locale

object DaisyBrowserUrl {
    /**
     * Only the first-party SOLVEX web surfaces may receive native workspace state.
     * The Daisy Web tab can browse arbitrary sites, so navigation support alone
     * must never grant a page access to local app data.
     */
    fun isTrustedDataSyncOrigin(input: String?): Boolean {
        if (input.isNullOrBlank()) return false
        val uri = runCatching { URI(input) }.getOrNull() ?: return false
        if (!"https".equals(uri.scheme, ignoreCase = true)) return false
        if (uri.rawUserInfo != null) return false
        if (uri.port != -1 && uri.port != 443) return false
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        return host in setOf(
            "uarefake.space",
            "www.uarefake.space",
            "uarefake.com",
            "www.uarefake.com"
        )
    }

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
