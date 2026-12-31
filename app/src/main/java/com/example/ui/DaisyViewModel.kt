package com.example.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import androidx.room.Room
import com.example.data.*
import com.example.engine.*
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import java.io.File

class DaisyViewModel(application: Application) : AndroidViewModel(application) {

    private val database: DaisyDatabase by lazy {
        val isTesting = try {
            Class.forName("org.robolectric.RobolectricTestRunner") != null
        } catch (e: Exception) {
            false
        }
        if (isTesting) {
            Room.inMemoryDatabaseBuilder(
                application,
                DaisyDatabase::class.java
            ).allowMainThreadQueries()
                .setQueryExecutor { it.run() }
                .setTransactionExecutor { it.run() }
                .build()
        } else {
            Room.databaseBuilder(
                application,
                DaisyDatabase::class.java,
                "daisy_core_db"
            )
                // Never erase user data to recover from an unknown schema version.
                // Add an explicit Room Migration before increasing DaisyDatabase.version.
                .build()
        }
    }

    val repository: DaisyRepository by lazy {
        DaisyRepository(database.daisyDao())
    }

    // Engine Instances
    val voiceCoPilot: VoiceCoPilot by lazy {
        VoiceCoPilot(application, repository, viewModelScope)
    }

    val ingressParser: IngressParser by lazy {
        IngressParser(repository)
    }

    val tetherManager: TetherManager by lazy {
        TetherManager(repository, voiceCoPilot)
    }

    val discoveryEngine: DiscoveryEngine by lazy {
        DiscoveryEngine(repository, voiceCoPilot)
    }

    val consensusEngine: ConsensusEngine by lazy {
        ConsensusEngine(repository, voiceCoPilot)
    }

    // UI Input state binding parameters
    val nodeNameInput = MutableStateFlow("Google AI Studio Node Alpha")
    val targetElementInput = MutableStateFlow("textarea.prompt-textarea")
    val targetBucketInput = MutableStateFlow("SOURCE")

    val userWrittenPrompt = MutableStateFlow("DAISY, build a decentralized ledger with local caching and Room database.")

    // Active nodes and state collections
    val ingressFiles: StateFlow<List<IngressFile>> = repository.ingressFiles
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val tetherNodes: StateFlow<List<DaisyTetherNode>> = repository.tetherNodes
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val discoveryLinks: StateFlow<List<DiscoveryLink>> = repository.discoveryLinks
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val consensusTasks: StateFlow<List<DaisyConsensusTask>> = repository.consensusTasks
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val logEvents: StateFlow<List<DaisyLogEvent>> = repository.logEvents
        .stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    val isSpeaking: StateFlow<Boolean> by lazy { voiceCoPilot.isSpeaking }
    val currentUtterance: StateFlow<String> by lazy { voiceCoPilot.currentUtterance }
    val waveAmplitudes: StateFlow<FloatArray> by lazy { voiceCoPilot.waveAmplitudes }

    init {
        // Preserve user work across launches. Seed default selectors only for a new local database.
        viewModelScope.launch {
            val existingNodes = repository.tetherNodes.first()
            if (existingNodes.isEmpty()) {
                tetherManager.bindToElement("Google AI Studio (Unverified)", "div.prompt-container", "SOURCE")
                tetherManager.bindToElement("Meta AI (Unverified)", "textarea[name='chat-prompt']", "MAIN")
            } else {
                // Older builds treated selector existence as an authenticated connection and
                // persisted token text in lastToken. Demote those legacy states and clear that
                // sensitive payload; a real authenticated WebView bridge is not implemented yet.
                existingNodes
                    .filter { it.status in setOf("CONNECTED", "SYNCING", "HOT_SWAPPING") || it.lastToken.isNotBlank() }
                    .forEach { node ->
                        repository.insertTetherNode(node.copy(status = "UNBOUND", lastToken = ""))
                    }
            }
            repository.log("DAISY Core initialized. Existing local workspace state preserved.", "INFO")
        }
    }

    /**
     * Binds a new custom element node using input values.
     */
    fun performBindElement(selectorPresentOnActivePage: Boolean = false) {
        viewModelScope.launch {
            val name = nodeNameInput.value.trim()
            val element = targetElementInput.value.trim()
            val bucket = targetBucketInput.value.trim().uppercase()
            if (name.isNotEmpty() && element.isNotEmpty()) {
                tetherManager.bindToElement(name, element, bucket, selectorPresentOnActivePage)
            } else {
                repository.log("Binding rejected: node name and CSS selector are required.", "ERROR")
            }
        }
    }

    fun confirmExistingNodeBinding(sessionId: String) {
        viewModelScope.launch {
            val node = repository.getTetherNodeById(sessionId) ?: return@launch
            repository.insertTetherNode(node.copy(status = "SELECTOR_PRESENT", errorCount = 0))
            repository.log("Selector '${node.targetElement}' was found on the active Web tab for ${node.name}; no authenticated tether session exists.", "INFO")
            voiceCoPilot.speak("Selector found for ${node.name}. No authenticated tether session has been established.")
        }
    }

    fun reportBindingFailure(message: String) {
        viewModelScope.launch {
            repository.log("Binding blocked: $message", "WARNING")
            voiceCoPilot.speak("Binding blocked. $message")
        }
    }

    /**
     * Deletes/Severs a node tether connection.
     */
    fun severTether(sessionId: String) {
        viewModelScope.launch {
            val node = repository.getTetherNodeById(sessionId)
            if (node != null) {
                repository.deleteTetherNode(sessionId)
                repository.log("Severed MMTAI anchor connection for node ${node.name}", "WARNING")
                voiceCoPilot.speak("Severed anchor connection for node ${node.name}.")
            }
        }
    }

    /**
     * Ingests a new file from manual prompt.
     */
    fun ingestManualFile(fileName: String, content: String) {
        viewModelScope.launch {
            if (fileName.isNotEmpty() && content.isNotEmpty()) {
                ingressParser.ingestFile(fileName, "sandbox/$fileName", content)
            }
        }
    }
    /**
     * Imports a user-selected text/source file without writing it to shared storage.
     * The size limit prevents accidental ingestion of very large or binary files.
     */
    fun importTextFile(uri: android.net.Uri) {
        viewModelScope.launch {
            try {
                val resolver = getApplication<Application>().contentResolver
                val displayName = resolver.query(
                    uri,
                    arrayOf(android.provider.OpenableColumns.DISPLAY_NAME),
                    null,
                    null,
                    null
                )?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }?.takeIf { it.isNotBlank() }?.substringAfterLast('/')?.substringAfterLast('\\')
                    ?: "imported-source.txt"

                val output = java.io.ByteArrayOutputStream()
                val input = resolver.openInputStream(uri)
                    ?: throw IllegalStateException("Unable to open the selected file.")
                input.use { stream ->
                    val buffer = ByteArray(4096)
                    var totalBytes = 0
                    while (true) {
                        val count = stream.read(buffer)
                        if (count < 0) break
                        totalBytes += count
                        if (totalBytes > 2 * 1024 * 1024) {
                            throw IllegalStateException("Selected file exceeds the 2 MB import limit.")
                        }
                        output.write(buffer, 0, count)
                    }
                }

                val content = output.toByteArray().toString(Charsets.UTF_8)
                if (content.isBlank()) throw IllegalStateException("Selected file is empty.")
                if (content.indexOf('\u0000') >= 0) {
                    throw IllegalStateException("Selected file appears to be binary; choose a text or source file.")
                }

                ingressParser.ingestFile(displayName, uri.toString(), content)
                repository.log("Imported user-selected file $displayName.", "SUCCESS")
                voiceCoPilot.speak("Imported $displayName.")
            } catch (error: Exception) {
                repository.log("File import failed: ${error.localizedMessage ?: "unreadable file"}.", "ERROR")
                voiceCoPilot.speak("File import failed. The selected file was not imported.")
            }
        }
    }

    /**
     * Imports and extracts a real ZIP file selected by the user.
     */
    fun importZipFile(uri: android.net.Uri) {
        viewModelScope.launch {
            repository.log("Opening selected ZIP archive...", "INFO")
            try {
                val context = getApplication<Application>()
                val inputStream = context.contentResolver.openInputStream(uri)
                    ?: throw IllegalStateException("Unable to open selected ZIP stream.")
                var entryCount = 0
                var importedCount = 0
                var totalBytes = 0L
                inputStream.use { source ->
                    java.util.zip.ZipInputStream(source).use { zip ->
                        var entry = zip.nextEntry
                        while (entry != null) {
                            entryCount += 1
                            if (entryCount > 500) throw IllegalStateException("ZIP exceeds the 500-entry safety limit.")
                            val path = entry.name.replace('\\', '/')
                            val pathSegments = path.split('/')
                            val safePath = !path.startsWith("/") && pathSegments.none { it == ".." }
                            val lower = path.lowercase()
                            val readable = listOf(".kt", ".java", ".json", ".xml", ".txt", ".md", ".properties", ".gradle", ".gradle.kts", ".toml", ".yaml", ".yml")
                                .any { lower.endsWith(it) }
                            if (!entry.isDirectory && safePath && readable &&
                                !path.contains("__MACOSX") && !path.endsWith(".DS_Store")) {
                                val output = java.io.ByteArrayOutputStream()
                                val buffer = ByteArray(4096)
                                var entryBytes = 0L
                                while (true) {
                                    val read = zip.read(buffer)
                                    if (read < 0) break
                                    entryBytes += read
                                    totalBytes += read
                                    if (entryBytes > 2L * 1024 * 1024) throw IllegalStateException("ZIP entry exceeds the 2 MB safety limit: $path")
                                    if (totalBytes > 20L * 1024 * 1024) throw IllegalStateException("ZIP exceeds the 20 MB expanded-size safety limit.")
                                    output.write(buffer, 0, read)
                                }
                                val shortName = path.substringAfterLast('/')
                                ingressParser.ingestFile(shortName, path, output.toString("UTF-8"))
                                importedCount += 1
                            }
                            zip.closeEntry()
                            entry = zip.nextEntry
                        }
                    }
                }
                if (importedCount > 0) {
                    repository.log("Successfully ingested $importedCount code files from ZIP archive.", "SUCCESS")
                    voiceCoPilot.speak("Successfully parsed and ingested $importedCount files from the ZIP archive.")
                } else {
                    repository.log("No compatible safe source files found in the ZIP archive.", "WARNING")
                    voiceCoPilot.speak("I couldn't find any compatible source files in that ZIP archive.")
                }
            } catch (e: Exception) {
                repository.log("ZIP ingestion failed: ${e.localizedMessage ?: "invalid archive"}", "ERROR")
                voiceCoPilot.speak("ZIP ingestion failed. The archive was not fully accepted.")
            }
        }
    }

    /**
     * Analyze requirements based on current user prompt.
     */
    fun analyzeCodebaseGaps() {
        viewModelScope.launch {
            val prompt = userWrittenPrompt.value
            val current = ingressFiles.value
            discoveryEngine.analyzeRequirements(prompt, current)
        }
    }

    /**
     * Triggers the Map-Reduce task allocation among connected tethers.
     */
    fun triggerMapReduce() {
        viewModelScope.launch {
            val prompt = userWrittenPrompt.value
            val activeNodes = tetherNodes.value.filter { it.status == "CONNECTED" }
            consensusEngine.distributeTask(prompt, activeNodes)
        }
    }

    /**
     * Force-trips the circuit breaker on a specific node to demonstrate self-healing routing.
     */
    fun forceTripNode(sessionId: String) {
        viewModelScope.launch {
            tetherManager.triggerCircuitBreaker(sessionId, "User manual injection override limit.")
        }
    }

    /**
     * Reconnects/resets a tripped node.
     */
    fun reconnectNode(sessionId: String) {
        viewModelScope.launch {
            val node = repository.getTetherNodeById(sessionId)
            if (node != null) {
                repository.insertTetherNode(node.copy(status = "UNBOUND", errorCount = 0))
                repository.log("Reset ${node.name}; selector must be verified again in the Web tab.", "WARNING")
                voiceCoPilot.speak("${node.name} requires selector verification before reconnecting.")
            }
        }
    }

    /**
     * Validates code typing consensus and automatically triggers Conflict Arbitration.
     */
    fun runConsensusValidation() {
        viewModelScope.launch {
            // Never manufacture node output. Consensus may only inspect real observed node content.
            consensusEngine.validateConsensusAndArbitrate()
        }
    }

    /**
     * Speaks a custom phrase.
     */
    fun speakCustom(text: String) {
        voiceCoPilot.speak(text)
    }

    /**
     * Clears all log events from telemetry.
     */
    fun clearLogs() {
        viewModelScope.launch {
            repository.clearAllLogs()
        }
    }

    override fun onCleared() {
        super.onCleared()
        voiceCoPilot.shutdown()
    }
}
