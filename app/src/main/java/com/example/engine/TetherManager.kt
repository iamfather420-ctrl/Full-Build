package com.example.engine

import com.example.data.DaisyTetherNode
import com.example.data.DaisyRepository
import kotlinx.coroutines.flow.first
import java.util.UUID

class TetherManager(
    private val repository: DaisyRepository,
    private val voiceCoPilot: VoiceCoPilot
) {

    /**
     * Binds to a user-authorized element. Assigns a unique session ID.
     */
    suspend fun bindToElement(
        name: String,
        targetElement: String,
        bucket: String,
        selectorPresentOnActivePage: Boolean = false
    ): String {
        val sessionId = "node_${UUID.randomUUID().toString().substring(0, 8)}"
        val node = DaisyTetherNode(
            sessionId = sessionId,
            name = name,
            targetElement = targetElement,
            status = if (selectorPresentOnActivePage) "SELECTOR_PRESENT" else "UNBOUND",
            targetBucket = bucket,
            lastToken = ""
        )
        repository.insertTetherNode(node)
        repository.log(
            if (selectorPresentOnActivePage) "Selector '$targetElement' was found on the active Web tab for $name. This is not an authenticated tether session. ID: $sessionId"
            else "Registered unverified selector '$targetElement' for $name. Open the Web tab and check it before use. ID: $sessionId",
            if (selectorPresentOnActivePage) "INFO" else "WARNING"
        )
        voiceCoPilot.speak(
            if (selectorPresentOnActivePage) "Selector found for $name. No authenticated tether session has been established."
            else "$name is registered but not connected. Check its selector in the Web tab."
        )
        return sessionId
    }

    /**
     * Writes token input into the element container.
     */
    suspend fun writeToInput(sessionId: String, tokenString: String) {
        val node = repository.getTetherNodeById(sessionId)
        if (node == null) {
            repository.log("Cannot write to input: Node $sessionId not found.", "ERROR")
            return
        }
        // Selector presence is not an authenticated browser session. Until a
        // native WebView bridge can prove origin, frame, target and delivery
        // acknowledgement, never persist, log or transmit supplied token data.
        repository.log(
            "Write blocked for " + node.name + ": authenticated WebView bridge is not configured. No token was stored or sent.",
            "WARNING"
        )
    }

    /**
     * Simulates DOM observer reading response streams token-by-token.
     * In a production Chrome context, this acts as the callback from MutationObserver.
     */
    suspend fun receiveResponseToken(sessionId: String, token: String) {
        val node = repository.getTetherNodeById(sessionId) ?: return
        // Response ingestion is disabled until a real authenticated WebView
        // observer is implemented. Do not persist arbitrary response tokens.
        repository.log(
            "Response ignored for " + node.name + ": authenticated WebView response bridge is not configured. No response data was stored.",
            "WARNING"
        )
    }

    /**
     * Instantly trips the circuit breaker on failures, rolls back state, and hot-swaps active tasks.
     */
    suspend fun triggerCircuitBreaker(sessionId: String, reason: String) {
        val node = repository.getTetherNodeById(sessionId) ?: return
        
        repository.log("Circuit breaker TRIPPED for ${node.name}: $reason", "CIRCUIT_BREAKER")
        voiceCoPilot.speak("${node.name} hit a limit. Automatically tripping circuit breaker and rerouting workload.")

        val brokenNode = node.copy(
            status = "RATE_LIMITED",
            errorCount = node.errorCount + 1,
            rateLimitedAt = System.currentTimeMillis()
        )
        repository.insertTetherNode(brokenNode)

        // Attempt a hot-swap to another healthy tethered session
        val healthyAlternative = repository.tetherNodes.first().firstOrNull { 
            it.sessionId != sessionId && it.status == "CONNECTED" 
        }

        if (healthyAlternative != null) {
            repository.log("Hot-swapped context to active node: ${healthyAlternative.name}", "ROUTING")
            voiceCoPilot.speak("Rerouting execution from broken node to open ${healthyAlternative.name} text box now.")
            
            // Move target bucket association or task mapping
            val remappedNode = healthyAlternative.copy(
                targetBucket = node.targetBucket,
                status = "HOT_SWAPPING"
            )
            repository.insertTetherNode(remappedNode)
        } else {
            repository.log("No healthy alternative node available to handle hot-swap!", "WARNING")
            voiceCoPilot.speak("Warning. No available backup nodes in current cluster. Session is stalled.")
        }
    }
}
