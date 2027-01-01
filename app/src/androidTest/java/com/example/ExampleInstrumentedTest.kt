package com.example

import android.view.ViewGroup
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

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
        val finished = CountDownLatch(1)
        val webViewRef = AtomicReference<WebView?>(null)

        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            scenario.onActivity { activity ->
                val webView = WebView(activity).apply {
                    settings.javaScriptEnabled = true
                    settings.domStorageEnabled = true
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            view: WebView?,
                            request: android.webkit.WebResourceRequest?
                        ): Boolean = com.example.browser.DaisyBrowserUrl.normalize(
                            request?.url?.toString().orEmpty()
                        ) == null

                        override fun onPageFinished(view: WebView?, url: String?) {
                            loadedUrl.set(url)
                            view?.evaluateJavascript("document.querySelector('body') !== null") { result ->
                                selectorPresent.set(result)
                                finished.countDown()
                            }
                        }
                    }
                }
                webViewRef.set(webView)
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
                    "Live HTTPS page did not finish loading in the Android WebView within 45 seconds",
                    finished.await(45, TimeUnit.SECONDS)
                )
                assertTrue("WebView did not load the expected HTTPS origin", loadedUrl.get()?.startsWith("https://example.com/") == true)
                assertEquals("true", selectorPresent.get())
                assertFalse(
                    "An external origin must not be trusted for first-party native workspace synchronization",
                    com.example.browser.DaisyBrowserUrl.isTrustedDataSyncOrigin(loadedUrl.get())
                )
            } finally {
                scenario.onActivity { activity ->
                    webViewRef.get()?.let { webView ->
                        activity.findViewById<ViewGroup>(android.R.id.content).removeView(webView)
                        webView.stopLoading()
                        webView.destroy()
                    }
                }
            }
        }
    }
}
