package com.example

import android.net.http.SslError
import android.view.ViewGroup
import android.webkit.SslErrorHandler
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ExampleInstrumentedTest {
    @Test
    fun useAppContext() {
        val appContext = InstrumentationRegistry.getInstrumentation().targetContext
        assertEquals("com.aistudio.daisycore.mmtai99", appContext.packageName)
    }

    @Test
    fun launcherIntentResolvesToMainActivity() {
        val appContext = InstrumentationRegistry.getInstrumentation().targetContext
        val launchIntent = appContext.packageManager.getLaunchIntentForPackage(appContext.packageName)
        assertNotNull("App package has no launcher intent", launchIntent)
        assertEquals(MainActivity::class.java.name, launchIntent?.component?.className)
    }

    @Test
    fun mainActivityLaunchesAndRendersAWindow() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                assertFalse("MainActivity unexpectedly finishing", activity.isFinishing)
                assertNotNull("MainActivity did not create a window", activity.window)
                assertTrue("Activity decor view is not visible", activity.window.decorView.isShown)
            }
        }
    }

    @Test
    fun browserLoadsLiveHttpsPageAndVerifiesCssSelectorOnDevice() {
        val loadedUrl = AtomicReference<String?>(null)
        val selectorPresent = AtomicReference<String?>(null)
        val loadFailure = AtomicReference<String?>(null)
        val finished = CountDownLatch(1)
        lateinit var webView: WebView

        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                webView = WebView(activity).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: WebResourceRequest?
                        ): Boolean {
                            return com.example.browser.DaisyBrowserUrl.normalize(
                                request?.url?.toString().orEmpty()
                            ) == null
                        }

                        override fun onReceivedError(
                            view: WebView?,
                            request: WebResourceRequest?,
                            error: WebResourceError?
                        ) {
                            if (request?.isForMainFrame == true) {
                                loadFailure.set(
                                    "WebView network error code=${error?.errorCode}, " +
                                        "description=${error?.description}, url=${request.url}"
                                )
                                finished.countDown()
                            }
                        }

                        override fun onReceivedHttpError(
                            view: WebView?,
                            request: WebResourceRequest?,
                            errorResponse: WebResourceResponse?
                        ) {
                            if (request?.isForMainFrame == true) {
                                loadFailure.set(
                                    "WebView HTTP error status=${errorResponse?.statusCode}, " +
                                        "reason=${errorResponse?.reasonPhrase}, url=${request.url}"
                                )
                                finished.countDown()
                            }
                        }

                        override fun onReceivedSslError(
                            view: WebView?,
                            handler: SslErrorHandler?,
                            error: SslError?
                        ) {
                            loadFailure.set("WebView TLS certificate error: ${error}")
                            handler?.cancel()
                            finished.countDown()
                        }

                        override fun onPageFinished(view: WebView?, url: String?) {
                            loadedUrl.set(url)
                            view?.evaluateJavascript("document.querySelector('body') !== null") {
                                selectorPresent.set(it)
                                finished.countDown()
                            } ?: run {
                                loadFailure.set("WebView was unavailable after page load")
                                finished.countDown()
                            }
                        }
                    }
                }

                // Attach the WebView to a window before starting navigation. This
                // exercises the same attached-view lifecycle used by the app UI.
                activity.findViewById<ViewGroup>(android.R.id.content).addView(
                    webView,
                    ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                )
                webView.loadUrl("https://example.com/")
            }

            try {
                assertTrue(
                    "Live HTTPS navigation did not complete within 60 seconds. " +
                        (loadFailure.get() ?: "No WebView network/TLS/HTTP callback was received."),
                    finished.await(60, TimeUnit.SECONDS)
                )
                assertEquals(
                    "Live HTTPS navigation failed: ${loadFailure.get()}",
                    null,
                    loadFailure.get()
                )
                assertEquals("https://example.com/", loadedUrl.get()?.trimEnd('/').plus("/"))
                assertEquals("true", selectorPresent.get())
                assertFalse(
                    "External page must not receive first-party native workspace state",
                    com.example.browser.DaisyBrowserUrl.isTrustedDataSyncOrigin(loadedUrl.get())
                )
            } finally {
                scenario.onActivity { activity ->
                    activity.findViewById<ViewGroup>(android.R.id.content).removeView(webView)
                    webView.destroy()
                }
            }
        }
    }
}
