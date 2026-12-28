package com.example

import androidx.compose.ui.test.assertExists
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.example.data.DaisyTetherNode
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DaisyControlsComposeTest {
    @get:Rule
    val composeRule = createComposeRule()

    @Test
    fun `tether buttons invoke bind trip reset and sever callbacks`() {
        var bindCount = 0
        var tripId = ""
        var resetId = ""
        var severId = ""
        val node = DaisyTetherNode(
            sessionId = "node_test",
            name = "Test anchor",
            targetElement = "textarea",
            status = "CONNECTED",
            targetBucket = "SOURCE",
            lastToken = ""
        )
        val unboundNode = DaisyTetherNode(
            sessionId = "unbound_test",
            name = "Unverified anchor",
            targetElement = "textarea",
            status = "UNBOUND",
            targetBucket = "MAIN",
            lastToken = ""
        )

        composeRule.setContent {
            TethersTabContent(
                tetherNodes = listOf(node, unboundNode),
                onBindClick = { bindCount++ },
                onTripClick = { tripId = it },
                onResetClick = { resetId = it },
                onSeverClick = { severId = it }
            )
        }

        composeRule.onNodeWithTag("bind_new_element_btn").assertExists().performClick()
        composeRule.onNodeWithTag("trip_node_node_test").assertExists().performClick()
        composeRule.onNodeWithTag("reconnect_node_unbound_test").assertExists().performClick()
        composeRule.onNodeWithTag("sever_node_node_test").assertExists().performClick()

        assertEquals(1, bindCount)
        assertEquals("node_test", tripId)
        assertEquals("unbound_test", resetId)
        assertEquals("node_test", severId)
    }

    @Test
    fun `ingress zip add and drop-zone controls invoke callbacks`() {
        var zipCount = 0
        var addCount = 0
        var dropCount = 0

        composeRule.setContent {
            IngressTabContent(
                ingressFiles = emptyList(),
                onDropZipClick = { zipCount++ },
                onAddFileClick = { addCount++ },
                onSimulateClick = { dropCount++ }
            )
        }

        composeRule.onNodeWithTag("drop_zip_btn").assertExists().performClick()
        composeRule.onNodeWithTag("add_file_btn").assertExists().performClick()
        composeRule.onNodeWithTag("ingress_drop_zone").assertExists().performClick()

        assertEquals(1, zipCount)
        assertEquals(1, addCount)
        assertEquals(1, dropCount)
    }
}
