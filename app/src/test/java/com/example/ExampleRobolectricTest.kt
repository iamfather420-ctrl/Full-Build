package com.example

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.example.ui.DaisyViewModel
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.ByteArrayOutputStream
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ExampleRobolectricTest {

  private suspend fun awaitCondition(timeoutMs: Long = 4000, condition: () -> Boolean) {
    val startTime = System.currentTimeMillis()
    while (!condition() && (System.currentTimeMillis() - startTime) < timeoutMs) {
      ShadowLooper.idleMainLooper()
      kotlinx.coroutines.delay(50)
    }
    ShadowLooper.idleMainLooper()
  }

  @Test
  fun `verify app launcher name is DAISY Core`() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val appName = context.getString(R.string.app_name)
    assertEquals("DAISY Core", appName)
  }

  @Test
  fun `verify viewModel pre-populates default tethers on launch`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)

    // Wait for asynchronous init insertions to propagate
    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    val nodes = viewModel.tetherNodes.value
    assertEquals(2, nodes.size)
    assertEquals("Google AI Studio (Unverified)", nodes[0].name)
    assertEquals("Meta AI (Unverified)", nodes[1].name)
  }

  @Test
  fun `default tether selectors are unverified until a page selector is checked`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }
    assertTrue(viewModel.tetherNodes.value.all { it.status == "UNBOUND" })
  }

  @Test
  fun `consensus fails closed without Map Reduce and observed node output`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }
    assertTrue(!viewModel.consensusEngine.validateConsensusAndArbitrate())
  }

  @Test
  fun `verify custom tether node binding`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)

    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    // Set input fields and perform binding
    viewModel.nodeNameInput.value = "Custom Node Gamma"
    viewModel.targetElementInput.value = "input#custom-query"
    viewModel.targetBucketInput.value = "METADATA"
    viewModel.performBindElement()

    // Wait until custom binding propagates
    awaitCondition { viewModel.tetherNodes.value.size == 3 }

    val updatedNodes = viewModel.tetherNodes.value
    val gammaNode = updatedNodes.find { it.name == "Custom Node Gamma" }
    assertNotNull(gammaNode)
    assertEquals("input#custom-query", gammaNode?.targetElement)
    assertEquals("METADATA", gammaNode?.targetBucket)
    assertEquals("UNBOUND", gammaNode?.status)
  }

  @Test
  fun `trip and reset never bypass selector verification`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }
    val node = viewModel.tetherNodes.value.first()
    viewModel.confirmExistingNodeBinding(node.sessionId)
    awaitCondition { viewModel.tetherNodes.value.firstOrNull { it.sessionId == node.sessionId }?.status == "SELECTOR_PRESENT" }
    viewModel.forceTripNode(node.sessionId)
    awaitCondition { viewModel.tetherNodes.value.firstOrNull { it.sessionId == node.sessionId }?.status == "RATE_LIMITED" }
    viewModel.reconnectNode(node.sessionId)
    awaitCondition { viewModel.tetherNodes.value.firstOrNull { it.sessionId == node.sessionId }?.status == "UNBOUND" }
    assertEquals("UNBOUND", viewModel.tetherNodes.value.first { it.sessionId == node.sessionId }.status)
  }


  @Test
  fun `tether token and response payloads are never persisted or logged`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }
    val node = viewModel.tetherNodes.value.first()
    viewModel.confirmExistingNodeBinding(node.sessionId)
    awaitCondition { viewModel.tetherNodes.value.firstOrNull { it.sessionId == node.sessionId }?.status == "SELECTOR_PRESENT" }

    val secret = "sensitive-test-token-DO-NOT-STORE"
    viewModel.tetherManager.writeToInput(node.sessionId, secret)
    viewModel.tetherManager.receiveResponseToken(node.sessionId, secret)
    awaitCondition { viewModel.logEvents.value.any { it.message.contains("authenticated WebView") } }

    val persisted = viewModel.tetherNodes.value.first { it.sessionId == node.sessionId }
    assertEquals("", persisted.lastToken)
    assertTrue(viewModel.logEvents.value.none { it.message.contains(secret) })
    assertEquals("SELECTOR_PRESENT", persisted.status)
  }

  @Test
  fun `verify severing tether removes node`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)

    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    val initialNodes = viewModel.tetherNodes.value
    val initialSize = initialNodes.size
    val targetId = initialNodes[0].sessionId

    viewModel.severTether(targetId)

    // Wait until sever operation completes
    awaitCondition { viewModel.tetherNodes.value.size == initialSize - 1 }

    val updatedNodes = viewModel.tetherNodes.value
    assertEquals(initialSize - 1, updatedNodes.size)
    assertTrue(updatedNodes.none { it.sessionId == targetId })
  }

  @Test
  fun `verify manual file ingestion`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)

    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    viewModel.ingestManualFile("SecureModule.kt", "class SecureModule { val key = 123 }")

    // Wait for manual file ingestion to propagate
    awaitCondition { viewModel.ingressFiles.value.any { it.name == "SecureModule.kt" } }

    val files = viewModel.ingressFiles.value
    val ingested = files.find { it.name == "SecureModule.kt" }
    
    assertNotNull(ingested)
    assertEquals("class SecureModule { val key = 123 }", ingested?.content)
  }

  @Test
  fun `ZIP ingress indexes source files into the local repository`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    val archive = ByteArrayOutputStream()
    ZipOutputStream(archive).use { zip ->
      zip.putNextEntry(ZipEntry("src/main/java/Sample.kt"))
      zip.write("class Sample".toByteArray(Charsets.UTF_8))
      zip.closeEntry()
    }
    viewModel.ingressParser.ingestZipArchive(archive.toByteArray())
    awaitCondition { viewModel.ingressFiles.value.any { it.name == "Sample.kt" } }
    assertEquals("class Sample", viewModel.ingressFiles.value.first { it.name == "Sample.kt" }.content)
  }

  @Test
  fun `Map Reduce reports blocked when no selector is verified`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    viewModel.triggerMapReduce()
    awaitCondition { viewModel.logEvents.value.any { it.message.contains("No active MMTAI tether nodes") } }
    assertTrue(viewModel.consensusTasks.value.isEmpty())
  }

  @Test
  fun `manual file entry stores user supplied content`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)
    awaitCondition { viewModel.tetherNodes.value.size == 2 }

    viewModel.ingestManualFile("DropSample.kt", "class DropSample")
    awaitCondition { viewModel.ingressFiles.value.any { it.name == "DropSample.kt" } }
    assertEquals("class DropSample", viewModel.ingressFiles.value.first { it.name == "DropSample.kt" }.content)
  }

  @Test
  fun `verify log telemetry events are registered`() = runBlocking {
    val application = ApplicationProvider.getApplicationContext<Application>()
    val viewModel = DaisyViewModel(application)

    // Wait until startup logs are registered
    awaitCondition { viewModel.logEvents.value.isNotEmpty() }

    // Verify initial log events exist
    val logs = viewModel.logEvents.value
    assertTrue(logs.any { it.message.contains("Existing local workspace state preserved") })

    // Verify clearing logs
    viewModel.clearLogs()
    
    // Wait until cleared
    awaitCondition { viewModel.logEvents.value.isEmpty() }

    val clearedLogs = viewModel.logEvents.value
    assertTrue(clearedLogs.isEmpty())
  }
}



