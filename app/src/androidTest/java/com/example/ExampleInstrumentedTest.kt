package com.example

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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
}
