package com.example.browser

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DaisyBrowserUrlTest {
    @Test fun `allows native state sync only on exact first-party HTTPS origins`() {
        assertEquals(true, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://uarefake.space/"))
        assertEquals(true, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://www.uarefake.com/account"))
        assertEquals(true, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://uarefake.space:443/path"))
    }

    @Test fun `blocks native state sync to external and lookalike origins`() {
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://aistudio.google.com/"))
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://www.meta.ai/"))
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin("http://uarefake.space/"))
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://uarefake.space.attacker.test/"))
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://uarefake.space:444/"))
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin("https://user@uarefake.space/"))
        assertEquals(false, DaisyBrowserUrl.isTrustedDataSyncOrigin(null))
    }

    @Test fun `adds https to a host without a scheme`() {
        assertEquals("https://aistudio.google.com/", DaisyBrowserUrl.normalize("aistudio.google.com/"))
    }
    @Test fun `accepts valid http and https addresses`() {
        assertEquals("https://www.meta.ai/", DaisyBrowserUrl.normalize("https://www.meta.ai/"))
        assertEquals("http://localhost:8080/", DaisyBrowserUrl.normalize("http://localhost:8080/"))
    }
    @Test fun `blocks executable and local file schemes`() {
        assertNull(DaisyBrowserUrl.normalize("javascript:alert(1)"))
        assertNull(DaisyBrowserUrl.normalize("file:///etc/passwd"))
        assertNull(DaisyBrowserUrl.normalize("data:text/html,hello"))
    }
    @Test fun `blocks malformed and credential-bearing URLs`() {
        assertNull(DaisyBrowserUrl.normalize("https://"))
        assertNull(DaisyBrowserUrl.normalize("https://user:pass@example.com"))
        assertNull(DaisyBrowserUrl.normalize(""))
    }
}
