package com.example.browser

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DaisyBrowserUrlTest {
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
