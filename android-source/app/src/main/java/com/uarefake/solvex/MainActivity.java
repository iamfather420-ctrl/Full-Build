package com.uarefake.solvex;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int REQUEST_ATTACHMENTS = 401;
    private static final int MAX_FILES = 3;
    private static final int MAX_FILE_BYTES = 512 * 1024;
    private static final int MAX_TOTAL_FILE_BYTES = 600 * 1024;
    private static final int OIDC_PORT = 49152;
    private static final String API = BuildConfig.SOLVEX_API_BASE_URL;
    private static final int BG = 0xff090f1b;
    private static final int PANEL = 0xff142033;
    private static final int FG = 0xfff0f4fa;
    private static final int MUTED = 0xffa5b2c5;
    private static final int ACCENT = 0xff7ce7c3;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private DraftStore drafts;
    private TokenVault vault;
    private volatile String sessionToken;
    private String activeDraftId = "";
    private boolean online;
    private TextView statusView;
    private TextView authView;
    private TextView attachmentView;
    private TextView jobView;
    private LinearLayout draftList;
    private EditText titleField;
    private EditText industryField;
    private EditText descriptionField;
    private EditText constraintsField;
    private EditText outcomeField;
    private final ArrayList<DraftStore.Attachment> attachments = new ArrayList<>();

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        drafts = new DraftStore(this);
        vault = new TokenVault(this);
        buildInterface();
        refreshNetworkState();
        sessionToken = vault.load();
        if (sessionToken != null) {
            setStatus("Checking the saved SOLVEX tenant session…");
            io.execute(() -> verifySession(sessionToken));
        } else {
            setAuth("Signed out · tenant verification required");
        }
        renderDrafts();
    }

    private void buildInterface() {
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(dp(18), dp(22), dp(18), dp(28));
        root.setBackgroundColor(BG);
        scroll.addView(root);
        setContentView(scroll);

        TextView eyebrow = label("SOLVEX · NATIVE MOBILE TERMINAL", 12, ACCENT);
        root.addView(eyebrow);
        TextView heading = label("Problem intake", 28, FG);
        heading.setPadding(0, dp(8), 0, dp(4));
        root.addView(heading);
        TextView intro = label("Local-first problem capture. SOLVEX processing starts only after a verified tenant sign-in and an online customer-trial request.", 14, MUTED);
        root.addView(intro);

        authView = label("Checking tenant session…", 13, MUTED);
        authView.setPadding(dp(12), dp(12), dp(12), dp(12));
        authView.setBackgroundColor(PANEL);
        root.addView(authView, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 16, 0, 8));
        Button signIn = button("Sign in with SOLVEX");
        signIn.setOnClickListener(v -> beginSignIn());
        root.addView(signIn);
        Button signOut = button("Sign out");
        signOut.setOnClickListener(v -> signOut());
        root.addView(signOut, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 6, 0, 10));

        statusView = label("Checking network…", 13, MUTED);
        statusView.setPadding(dp(12), dp(10), dp(12), dp(10));
        statusView.setBackgroundColor(PANEL);
        root.addView(statusView, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 0, 0, 16));

        root.addView(label("PROBLEM DETAILS", 12, ACCENT), margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 4, 0, 8));
        titleField = field("Short problem title", false, 1);
        industryField = field("Industry or business area", false, 1);
        descriptionField = field("Describe the situation, affected systems and impact", true, 5);
        constraintsField = field("Constraints and requirements · one per line", true, 4);
        outcomeField = field("Desired outcome (optional)", true, 3);
        root.addView(titleField);
        root.addView(industryField, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));
        root.addView(descriptionField, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));
        root.addView(constraintsField, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));
        root.addView(outcomeField, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));

        root.addView(label("SUPPORTING DOCUMENTS · UP TO 3 FILES / 600 KiB TOTAL", 12, ACCENT),
                margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 18, 0, 6));
        attachmentView = label("No files attached. PDFs, PNG/JPEG images, JSON and plain text are accepted.", 12, MUTED);
        root.addView(attachmentView);
        Button attach = button("Attach supporting documents");
        attach.setOnClickListener(v -> chooseFiles());
        root.addView(attach, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));

        Button save = button("Save draft on this device");
        save.setOnClickListener(v -> saveDraftFromForm());
        root.addView(save, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 14, 0, 0));
        Button submit = button("Submit to SOLVEX / queue if offline");
        submit.setBackgroundTintList(ColorStateList.valueOf(ACCENT));
        submit.setTextColor(BG);
        submit.setOnClickListener(v -> submitCurrentDraft());
        root.addView(submit, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));
        Button sync = button("Sync queued drafts");
        sync.setOnClickListener(v -> syncQueuedDrafts());
        root.addView(sync, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));

        root.addView(label("JOB READBACK", 12, ACCENT), margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 20, 0, 6));
        jobView = label("No active job selected.", 12, MUTED);
        root.addView(jobView);
        Button refresh = button("Refresh selected job status");
        refresh.setOnClickListener(v -> refreshSelectedJob());
        root.addView(refresh, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));

        root.addView(label("FILE TRANSFER", 12, ACCENT), margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 20, 0, 6));
        Button shareDraft = button("Share draft via Android / Bluetooth");
        shareDraft.setOnClickListener(v -> shareCurrentDraft());
        root.addView(shareDraft);
        Button shareAttachment = button("Share latest attachment via Android / Bluetooth");
        shareAttachment.setOnClickListener(v -> shareLatestAttachment());
        root.addView(shareAttachment, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 8, 0, 0));

        root.addView(label("SAVED ON THIS DEVICE", 12, ACCENT), margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 22, 0, 8));
        draftList = new LinearLayout(this);
        draftList.setOrientation(LinearLayout.VERTICAL);
        root.addView(draftList);

        TextView safety = label("Offline mode stores drafts and attachments locally; it does not execute the SOLVEX engine offline. Bluetooth transfer uses Android's user-approved share sheet. This app does not root the device, flash firmware, change bootloader state or replace Android OS components.", 11, MUTED);
        safety.setPadding(0, dp(20), 0, 0);
        root.addView(safety);
    }

    private TextView label(String text, int size, int color) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(color);
        return view;
    }

    private EditText field(String hint, boolean multiline, int minLines) {
        EditText view = new EditText(this);
        view.setHint(hint);
        view.setTextColor(FG);
        view.setHintTextColor(MUTED);
        view.setTextSize(14);
        view.setPadding(dp(12), dp(10), dp(12), dp(10));
        view.setBackgroundTintList(ColorStateList.valueOf(0xff42536b));
        view.setBackgroundColor(PANEL);
        view.setMinLines(minLines);
        view.setSingleLine(!multiline);
        if (multiline) {
            view.setGravity(android.view.Gravity.TOP | android.view.Gravity.START);
            view.setInputType(android.text.InputType.TYPE_CLASS_TEXT |
                    android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE |
                    android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        } else {
            view.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            view.setImeOptions(EditorInfo.IME_ACTION_NEXT);
        }
        return view;
    }

    private Button button(String text) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(14);
        button.setTextColor(FG);
        button.setBackgroundTintList(ColorStateList.valueOf(0xff26374f));
        return button;
    }

    private LinearLayout.LayoutParams margin(int width, int height, int left, int top, int right, int bottom) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(width, height);
        params.setMargins(left == 0 ? 0 : dp(left), dp(top), right == 0 ? 0 : dp(right), dp(bottom));
        return params;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void setStatus(String message) {
        runOnUiThread(() -> statusView.setText((online ? "ONLINE · " : "OFFLINE · ") + message));
    }

    private void setAuth(String message) {
        runOnUiThread(() -> authView.setText(message));
    }

    private void refreshNetworkState() {
        online = isNetworkAvailable();
        if (statusView != null) {
            statusView.setText((online ? "ONLINE" : "OFFLINE") +
                    (online ? " · SOLVEX API reachable when authenticated" : " · drafts remain available locally"));
        }
    }

    private boolean isNetworkAvailable() {
        try {
            ConnectivityManager manager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            Network network = manager.getActiveNetwork();
            if (network == null) return false;
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            return capabilities != null && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
        } catch (Exception error) {
            return false;
        }
    }

    @Override protected void onResume() {
        super.onResume();
        refreshNetworkState();
    }

    private void beginSignIn() {
        if (!isNetworkAvailable()) {
            setStatus("Connect to the internet before tenant sign-in. Offline drafts remain available.");
            return;
        }
        setStatus("Starting verified OIDC sign-in with PKCE…");
        io.execute(() -> {
            ServerSocket server = null;
            try {
                JSONObject config = requestJson("/api/mobile-auth/config", "GET", null, null);
                String authorizationEndpoint = config.getString("authorization_endpoint");
                String clientId = config.getString("client_id");
                String scope = config.getString("scope");
                String resource = config.getString("resource");
                String redirectUri = config.optString("redirect_uri", "");
                Uri redirect = Uri.parse(redirectUri);
                if (!"http".equals(redirect.getScheme()) || !"127.0.0.1".equals(redirect.getHost()) ||
                        redirect.getPort() != OIDC_PORT || !"/callback".equals(redirect.getPath())) {
                    throw new IllegalStateException("Native OIDC loopback redirect is not configured on the SOLVEX API.");
                }
                String verifier = randomToken(32);
                String state = randomToken(32);
                String nonce = randomToken(32);
                String challenge = base64Url(MessageDigest.getInstance("SHA-256")
                        .digest(verifier.getBytes(StandardCharsets.UTF_8)));

                server = new ServerSocket();
                server.setReuseAddress(true);
                server.bind(new java.net.InetSocketAddress(InetAddress.getByName("127.0.0.1"), OIDC_PORT), 1);
                server.setSoTimeout(180_000);
                ServerSocket callbackServer = server;
                new Thread(() -> acceptOidcCallback(callbackServer, verifier, state, nonce, redirectUri), "solvex-oidc-loopback").start();

                Uri authorization = Uri.parse(authorizationEndpoint).buildUpon()
                        .appendQueryParameter("client_id", clientId)
                        .appendQueryParameter("redirect_uri", redirectUri)
                        .appendQueryParameter("response_type", "code")
                        .appendQueryParameter("scope", scope)
                        .appendQueryParameter("resource", resource)
                        .appendQueryParameter("code_challenge", challenge)
                        .appendQueryParameter("code_challenge_method", "S256")
                        .appendQueryParameter("state", state)
                        .appendQueryParameter("nonce", nonce)
                        .build();
                runOnUiThread(() -> {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, authorization));
                    } catch (Exception error) {
                        setStatus("No browser is available for secure sign-in.");
                    }
                });
            } catch (Exception error) {
                if (server != null) try { server.close(); } catch (Exception ignored) {}
                setStatus("Sign-in could not start: " + safeMessage(error));
            }
        });
    }

    private void acceptOidcCallback(ServerSocket server, String verifier, String expectedState, String nonce, String redirectUri) {
        try (ServerSocket listener = server; Socket socket = listener.accept()) {
            socket.setSoTimeout(15_000);
            BufferedReader reader = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
            String requestLine = reader.readLine();
            String line;
            while ((line = reader.readLine()) != null && !line.isEmpty()) { }
            String[] requestParts = requestLine == null ? new String[0] : requestLine.split(" ");
            if (requestParts.length < 2 || !requestParts[0].equals("GET") || !requestParts[1].startsWith("/callback?")) {
                writeBrowserResponse(socket, "Sign-in callback was not recognized.");
                return;
            }
            String target = requestParts[1];
            Uri callback = Uri.parse("http://127.0.0.1" + target);
            String state = callback.getQueryParameter("state");
            String code = callback.getQueryParameter("code");
            String providerError = callback.getQueryParameter("error");
            if (providerError != null) {
                writeBrowserResponse(socket, "The identity provider declined sign-in. Return to SOLVEX and try again.");
                setStatus("Identity provider returned: " + providerError);
                return;
            }
            if (code == null || state == null || !constantTimeEquals(state, expectedState)) {
                writeBrowserResponse(socket, "Sign-in state could not be verified. Close this page and retry.");
                setStatus("OIDC state validation failed. No session was saved.");
                return;
            }
            writeBrowserResponse(socket, "SOLVEX sign-in received. Tap Return to SOLVEX to continue.");
            JSONObject exchange = new JSONObject();
            exchange.put("code", code);
            exchange.put("code_verifier", verifier);
            exchange.put("redirect_uri", redirectUri);
            exchange.put("state", expectedState);
            exchange.put("nonce", nonce);
            JSONObject result = requestJson("/api/mobile-auth/token-exchange", "POST", null, exchange);
            String token = result.optString("token", "");
            if (!token.matches("[a-f0-9]{64}")) throw new IllegalStateException("SOLVEX did not return a valid tenant session.");
            JSONObject session = requestJson("/api/auth/tenant-session", "GET", token, null);
            JSONObject user = session.optJSONObject("user");
            JSONObject tenant = session.optJSONObject("tenant");
            if (user == null || tenant == null || !user.optString("id").equals(tenant.optString("user_id"))
                    || tenant.optString("tenant_id").isEmpty() || tenant.optString("role").isEmpty()) {
                throw new IllegalStateException("SOLVEX did not confirm an active tenant membership.");
            }
            vault.save(token);
            sessionToken = token;
            String email = user.optString("email", "Verified SOLVEX account");
            String role = tenant.optString("role");
            setAuth("SIGNED IN · " + email + " · " + role);
            setStatus("Tenant session verified. Problem submission is available.");
        } catch (Exception error) {
            setStatus("Sign-in was not confirmed: " + safeMessage(error));
        }
    }

    private void writeBrowserResponse(Socket socket, String message) {
        try {
            String html = "<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>" +
                    "<body style='font:16px sans-serif;background:#090f1b;color:#f0f4fa;padding:32px'>" +
                    "<h2>SOLVEX Mobile</h2><p>" + message + "</p>" +
                    "<a style='display:inline-block;padding:14px;background:#7ce7c3;color:#090f1b;border-radius:8px' href='solvex://auth/complete'>Return to SOLVEX</a></body>";
            byte[] body = html.getBytes(StandardCharsets.UTF_8);
            OutputStream out = socket.getOutputStream();
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: " +
                    body.length + "\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(body);
            out.flush();
        } catch (Exception ignored) { }
    }

    private void verifySession(String token) {
        try {
            JSONObject session = requestJson("/api/auth/tenant-session", "GET", token, null);
            JSONObject user = session.optJSONObject("user");
            JSONObject tenant = session.optJSONObject("tenant");
            if (user == null || tenant == null || !user.optString("id").equals(tenant.optString("user_id"))
                    || tenant.optString("tenant_id").isEmpty() || tenant.optString("role").isEmpty()) {
                throw new IllegalStateException("Tenant membership is not active.");
            }
            sessionToken = token;
            setAuth("SIGNED IN · " + user.optString("email", "Verified account") + " · " + tenant.optString("role"));
            setStatus("Tenant session verified.");
        } catch (Exception error) {
            vault.clear();
            sessionToken = null;
            setAuth("Signed out · " + safeMessage(error));
        }
    }

    private void signOut() {
        String token = sessionToken;
        io.execute(() -> {
            try {
                if (token != null) requestJson("/api/mobile-auth/logout", "POST", token, new JSONObject());
            } catch (Exception ignored) { }
            vault.clear();
            sessionToken = null;
            setAuth("Signed out · local session cleared");
            setStatus("Local SOLVEX session cleared.");
        });
    }

    private JSONObject requestJson(String path, String method, String token, JSONObject body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(API + path).openConnection();
        connection.setRequestMethod(method);
        connection.setConnectTimeout(12_000);
        connection.setReadTimeout(30_000);
        connection.setUseCaches(false);
        connection.setRequestProperty("Accept", "application/json");
        if (token != null) connection.setRequestProperty("Authorization", "Bearer " + token);
        if (body != null) {
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
        }
        int code = connection.getResponseCode();
        String response = readResponse(connection, code);
        connection.disconnect();
        JSONObject payload = response.isEmpty() ? new JSONObject() : new JSONObject(response);
        if (code < 200 || code >= 300) {
            String message = payload.optString("message", payload.optString("state", "SOLVEX API request failed (" + code + ")."));
            throw new ApiException(code, message, payload);
        }
        return payload;
    }

    private String readResponse(HttpURLConnection connection, int code) throws Exception {
        InputStream stream = code >= 400 ? connection.getErrorStream() : connection.getInputStream();
        if (stream == null) return "";
        try (InputStream input = stream; ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
                if (output.size() > 2 * 1024 * 1024) throw new IllegalStateException("SOLVEX response exceeded the mobile limit.");
            }
            return output.toString("UTF-8");
        }
    }

    private DraftStore.Draft saveDraftFromForm() {
        DraftStore.Draft draft = activeDraftId.isEmpty() ? new DraftStore.Draft() : drafts.get(activeDraftId);
        if (draft == null) draft = new DraftStore.Draft();
        draft.title = titleField.getText().toString().trim();
        draft.industry = industryField.getText().toString().trim();
        draft.description = descriptionField.getText().toString().trim();
        draft.expectedOutcome = outcomeField.getText().toString().trim();
        draft.constraintsJson = constraintsToJson(constraintsField.getText().toString()).toString();
        draft.attachments.clear();
        draft.attachments.addAll(attachments);
        if (draft.status.equals("LOCAL_DRAFT")) draft.status = "QUEUED";
        drafts.save(draft);
        activeDraftId = draft.id;
        renderDrafts();
        return draft;
    }

    private JSONArray constraintsToJson(String value) {
        JSONArray array = new JSONArray();
        for (String line : value.split("\\r?\\n")) {
            String constraint = line.trim();
            if (!constraint.isEmpty()) array.put(constraint);
        }
        return array;
    }

    private void submitCurrentDraft() {
        DraftStore.Draft draft = saveDraftFromForm();
        if (!isNetworkAvailable()) {
            drafts.updateState(draft.id, "QUEUED_OFFLINE", draft.problemId, draft.jobId);
            setStatus("Saved locally. Connect to submit; no engine execution occurs offline.");
            renderDrafts();
            return;
        }
        if (sessionToken == null) {
            drafts.updateState(draft.id, "WAITING_FOR_SIGN_IN", draft.problemId, draft.jobId);
            setStatus("Draft saved locally. Sign in with the verified tenant account before submission.");
            renderDrafts();
            return;
        }
        io.execute(() -> syncOneDraft(draft.id));
    }

    private void syncQueuedDrafts() {
        if (!isNetworkAvailable() || sessionToken == null) {
            setStatus("Connect and sign in before syncing queued drafts.");
            return;
        }
        io.execute(() -> {
            for (DraftStore.Draft draft : drafts.list()) {
                if (draft.status.startsWith("QUEUED") || draft.status.equals("WAITING_FOR_SIGN_IN") || draft.status.equals("PROBLEM_PERSISTED") || draft.status.equals("TRIAL_BLOCKED")) {
                    syncOneDraft(draft.id);
                }
            }
        });
    }

    private void syncOneDraft(String id) {
        DraftStore.Draft draft = drafts.get(id);
        if (draft == null) return;
        try {
            String problemId = draft.problemId;
            if (problemId.isEmpty()) {
                JSONObject created = createProblem(draft);
                JSONObject problem = created.optJSONObject("problem");
                problemId = problem == null ? "" : problem.optString("id", problem.optString("problem_id", ""));
                if (problemId.isEmpty()) throw new IllegalStateException("SOLVEX did not return a persisted problem ID.");
                drafts.updateState(draft.id, "PROBLEM_PERSISTED", problemId, "");
                draft.problemId = problemId;
            }
            draft.problemId = problemId;
            if (draft.jobId.isEmpty()) {
                JSONObject trial = requestJson("/api/enterprise/problems/" + problemId + "/customer-trial",
                        "POST", sessionToken, new JSONObject());
                String jobId = trial.optString("job_id", "");
                String state = trial.optString("state", "CUSTOMER_TRIAL_RESPONSE");
                if (!jobId.isEmpty()) {
                    drafts.updateState(draft.id, "TRIAL_RUNNING", problemId, jobId);
                    runOnUiThread(() -> jobView.setText("Problem: " + problemId + "\nJob: " + jobId + "\nState: " + state));
                    setStatus("SOLVEX accepted the bounded customer trial. Refresh for persisted job status.");
                } else {
                    drafts.updateState(draft.id, "TRIAL_BLOCKED", problemId, "");
                    setStatus("Problem persisted, but the customer trial was not started: " + state);
                }
            } else {
                drafts.updateState(draft.id, "TRIAL_RUNNING", problemId, draft.jobId);
                setStatus("Problem is already linked to job " + draft.jobId + ".");
            }
        } catch (Exception error) {
            String status = draft.problemId.isEmpty() ? "SUBMISSION_BLOCKED" : "TRIAL_BLOCKED";
            drafts.updateState(draft.id, status, draft.problemId, draft.jobId);
            setStatus("SOLVEX did not confirm the requested step: " + safeMessage(error));
        } finally {
            runOnUiThread(this::renderDrafts);
        }
    }

    private JSONObject createProblem(DraftStore.Draft draft) throws Exception {
        String boundary = "SOLVEX-" + UUID.randomUUID().toString().replace("-", "");
        HttpURLConnection connection = (HttpURLConnection) new URL(API + "/api/enterprise/problems").openConnection();
        connection.setRequestMethod("POST");
        connection.setConnectTimeout(15_000);
        connection.setReadTimeout(45_000);
        connection.setDoOutput(true);
        connection.setUseCaches(false);
        connection.setRequestProperty("Authorization", "Bearer " + sessionToken);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
        connection.setChunkedStreamingMode(8192);
        try (DataOutputStream out = new DataOutputStream(connection.getOutputStream())) {
            writeField(out, boundary, "title", draft.title);
            writeField(out, boundary, "industry", draft.industry);
            writeField(out, boundary, "description", draft.description);
            writeField(out, boundary, "constraints", draft.constraintsJson);
            if (!draft.expectedOutcome.isEmpty()) writeField(out, boundary, "expected_outcome", draft.expectedOutcome);
            for (DraftStore.Attachment attachment : draft.attachments) {
                File file = new File(attachment.path);
                if (!file.isFile() || file.length() > MAX_FILE_BYTES) throw new IllegalStateException("An attached file is missing or exceeds 512 KiB.");
                out.writeBytes("--" + boundary + "\r\n");
                out.writeBytes("Content-Disposition: form-data; name=\"files\"; filename=\"" + safeFileName(attachment.fileName) + "\"\r\n");
                out.writeBytes("Content-Type: " + attachment.contentType + "\r\n\r\n");
                try (FileInputStream input = new FileInputStream(file)) {
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = input.read(buffer)) != -1) out.write(buffer, 0, count);
                }
                out.writeBytes("\r\n");
            }
            out.writeBytes("--" + boundary + "--\r\n");
            out.flush();
        }
        int code = connection.getResponseCode();
        String response = readResponse(connection, code);
        connection.disconnect();
        JSONObject payload = response.isEmpty() ? new JSONObject() : new JSONObject(response);
        if (code < 200 || code >= 300) {
            throw new ApiException(code, payload.optString("message", payload.optString("state", "Problem persistence failed (" + code + ").")), payload);
        }
        return payload;
    }

    private void writeField(DataOutputStream out, String boundary, String name, String value) throws Exception {
        out.writeBytes("--" + boundary + "\r\n");
        out.writeBytes("Content-Disposition: form-data; name=\"" + name + "\"\r\n");
        out.writeBytes("Content-Type: text/plain; charset=utf-8\r\n\r\n");
        out.write(value.getBytes(StandardCharsets.UTF_8));
        out.writeBytes("\r\n");
    }

    private void chooseFiles() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(intent, REQUEST_ATTACHMENTS);
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQUEST_ATTACHMENTS || resultCode != RESULT_OK || data == null) return;
        ArrayList<Uri> selected = new ArrayList<>();
        if (data.getClipData() != null) {
            for (int i = 0; i < data.getClipData().getItemCount(); i++) selected.add(data.getClipData().getItemAt(i).getUri());
        } else if (data.getData() != null) selected.add(data.getData());
        int currentTotal = 0;
        for (DraftStore.Attachment item : attachments) currentTotal += (int) item.sizeBytes;
        for (Uri uri : selected) {
            if (attachments.size() >= MAX_FILES) break;
            try {
                DraftStore.Attachment item = copyAttachment(uri);
                if (currentTotal + item.sizeBytes > MAX_TOTAL_FILE_BYTES) {
                    new File(item.path).delete();
                    setStatus("Combined supporting documents cannot exceed 600 KiB.");
                    break;
                }
                attachments.add(item);
                currentTotal += (int) item.sizeBytes;
            } catch (Exception error) {
                setStatus("File was not attached: " + safeMessage(error));
            }
        }
        updateAttachmentLabel();
    }

    private DraftStore.Attachment copyAttachment(Uri uri) throws Exception {
        String name = displayName(uri);
        String contentType = detectContentType(uri, name);
        File directory = new File(getFilesDir(), "attachments");
        if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException("Could not create local attachment storage.");
        File destination = new File(directory, UUID.randomUUID().toString() + "_" + safeFileName(name));
        long size = 0;
        try (InputStream input = getContentResolver().openInputStream(uri);
             FileOutputStream output = new FileOutputStream(destination)) {
            if (input == null) throw new IllegalStateException("The selected file could not be opened.");
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                size += count;
                if (size > MAX_FILE_BYTES) throw new IllegalStateException("Each supporting document must be 512 KiB or smaller.");
                output.write(buffer, 0, count);
            }
        } catch (Exception error) {
            destination.delete();
            throw error;
        }
        if (size == 0) { destination.delete(); throw new IllegalStateException("Empty files cannot be attached."); }
        return new DraftStore.Attachment(name, destination.getAbsolutePath(), contentType, size);
    }

    private String detectContentType(Uri uri, String name) throws Exception {
        byte[] head = new byte[8];
        int count;
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IllegalStateException("Cannot inspect the selected file.");
            count = input.read(head);
        }
        if (count >= 5 && new String(head, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-")) return "application/pdf";
        if (count >= 8 && (head[0] & 255) == 137 && head[1] == 80 && head[2] == 78 && head[3] == 71) return "image/png";
        if (count >= 3 && (head[0] & 255) == 255 && (head[1] & 255) == 216 && (head[2] & 255) == 255) return "image/jpeg";
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".json") || lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".csv")) {
            return lower.endsWith(".json") ? "application/json" : "text/plain";
        }
        throw new IllegalArgumentException("Supported documents: PDF, PNG, JPEG, JSON or plain text.");
    }

    private String displayName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, null, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (index >= 0) return cursor.getString(index);
            }
        } catch (Exception ignored) { }
        String value = uri.getLastPathSegment();
        return value == null ? "supporting-document" : value;
    }

    private String safeFileName(String value) {
        String cleaned = value == null ? "document" : value.replaceAll("[^A-Za-z0-9._-]", "_");
        if (cleaned.isEmpty()) cleaned = "document";
        return cleaned.substring(0, Math.min(120, cleaned.length()));
    }

    private void updateAttachmentLabel() {
        if (attachments.isEmpty()) {
            attachmentView.setText("No files attached. PDFs, PNG/JPEG images, JSON and plain text are accepted.");
            return;
        }
        StringBuilder value = new StringBuilder();
        for (DraftStore.Attachment item : attachments) {
            if (value.length() > 0) value.append("\n");
            value.append(item.fileName).append(" · ").append(item.sizeBytes).append(" bytes");
        }
        attachmentView.setText(value.toString());
    }

    private void renderDrafts() {
        if (draftList == null) return;
        draftList.removeAllViews();
        List<DraftStore.Draft> saved = drafts.list();
        if (saved.isEmpty()) {
            draftList.addView(label("No local drafts yet.", 12, MUTED));
            return;
        }
        for (DraftStore.Draft draft : saved) {
            Button item = button(draft.title + " · " + draft.status);
            item.setOnClickListener(v -> loadDraft(draft.id));
            draftList.addView(item, margin(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT, 0, 4, 0, 0));
        }
    }

    private void loadDraft(String id) {
        DraftStore.Draft draft = drafts.get(id);
        if (draft == null) return;
        activeDraftId = draft.id;
        titleField.setText(draft.title);
        industryField.setText(draft.industry);
        descriptionField.setText(draft.description);
        outcomeField.setText(draft.expectedOutcome);
        constraintsField.setText(constraintsToLines(draft.constraintsJson));
        attachments.clear();
        attachments.addAll(draft.attachments);
        updateAttachmentLabel();
        jobView.setText("Problem: " + draft.problemId + "\nJob: " + draft.jobId + "\nState: " + draft.status);
        setStatus("Loaded local draft " + draft.id);
    }

    private String constraintsToLines(String value) {
        try {
            JSONArray array = new JSONArray(value);
            ArrayList<String> lines = new ArrayList<>();
            for (int i = 0; i < array.length(); i++) lines.add(array.optString(i));
            return android.text.TextUtils.join("\n", lines);
        } catch (Exception error) {
            return "";
        }
    }

    private void refreshSelectedJob() {
        if (activeDraftId.isEmpty()) {
            setStatus("Load a saved draft first.");
            return;
        }
        DraftStore.Draft draft = drafts.get(activeDraftId);
        if (draft == null || draft.problemId.isEmpty() || draft.jobId.isEmpty() || sessionToken == null) {
            setStatus("A persisted problem, job ID and verified tenant session are required for readback.");
            return;
        }
        io.execute(() -> {
            try {
                JSONObject response = requestJson("/api/enterprise/problems/" + draft.problemId +
                        "/solution-jobs/" + draft.jobId, "GET", sessionToken, null);
                JSONObject job = response.optJSONObject("job");
                String state = job == null ? response.optString("state") : job.optString("status", "STATUS_UNAVAILABLE");
                runOnUiThread(() -> jobView.setText("Problem: " + draft.problemId + "\nJob: " + draft.jobId +
                        "\nPersisted job status: " + state + "\nPublication: not authorized · Delivery: not authorized"));
                setStatus("Tenant-scoped job readback confirmed.");
            } catch (Exception error) {
                setStatus("Job readback not confirmed: " + safeMessage(error));
            }
        });
    }

    private void shareCurrentDraft() {
        DraftStore.Draft draft = activeDraftId.isEmpty() ? saveDraftFromForm() : drafts.get(activeDraftId);
        if (draft == null) return;
        try {
            JSONObject value = new JSONObject();
            value.put("schema", "SOLVEX_MOBILE_DRAFT_V1");
            value.put("title", draft.title);
            value.put("industry", draft.industry);
            value.put("description", draft.description);
            value.put("constraints", new JSONArray(draft.constraintsJson));
            value.put("expected_outcome", draft.expectedOutcome);
            value.put("status", draft.status);
            value.put("problem_id", draft.problemId);
            value.put("job_id", draft.jobId);
            JSONArray docs = new JSONArray();
            for (DraftStore.Attachment item : draft.attachments) docs.put(item.fileName);
            value.put("supporting_documents", docs);
            File directory = new File(getFilesDir(), "shared");
            if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException("Share storage unavailable.");
            File file = new File(directory, "solvex-draft-" + draft.id + ".json");
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(value.toString(2).getBytes(StandardCharsets.UTF_8));
            }
            shareFile(file, "application/json");
        } catch (Exception error) {
            setStatus("Draft export failed: " + safeMessage(error));
        }
    }

    private void shareLatestAttachment() {
        if (attachments.isEmpty()) {
            setStatus("Attach a document first.");
            return;
        }
        DraftStore.Attachment attachment = attachments.get(attachments.size() - 1);
        try {
            File source = new File(attachment.path);
            File directory = new File(getFilesDir(), "shared");
            if (!directory.exists() && !directory.mkdirs()) throw new IllegalStateException("Share storage unavailable.");
            File target = new File(directory, safeFileName(attachment.fileName));
            try (FileInputStream input = new FileInputStream(source); FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            }
            shareFile(target, attachment.contentType);
        } catch (Exception error) {
            setStatus("File share could not start: " + safeMessage(error));
        }
    }

    private void shareFile(File file, String mime) {
        Uri uri = ShareFileProvider.uriFor(this, file);
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType(mime);
        send.putExtra(Intent.EXTRA_STREAM, uri);
        send.setClipData(ClipData.newUri(getContentResolver(), file.getName(), uri));
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(Intent.createChooser(send, "Share with Bluetooth or another app"));
    }

    private String randomToken(int bytes) throws Exception {
        byte[] value = new byte[bytes];
        new SecureRandom().nextBytes(value);
        return base64Url(value);
    }

    private String base64Url(byte[] value) {
        return android.util.Base64.encodeToString(value, android.util.Base64.URL_SAFE |
                android.util.Base64.NO_WRAP | android.util.Base64.NO_PADDING);
    }

    private boolean constantTimeEquals(String left, String right) {
        return MessageDigest.isEqual(left.getBytes(StandardCharsets.UTF_8), right.getBytes(StandardCharsets.UTF_8));
    }

    private String safeMessage(Exception error) {
        String message = error.getMessage();
        if (message == null || message.trim().isEmpty()) return error.getClass().getSimpleName();
        String cleaned = message.replaceAll("[\\r\\n]+", " ");
        return cleaned.substring(0, Math.min(220, cleaned.length()));
    }

    private static final class ApiException extends Exception {
        final int status;
        final JSONObject payload;
        ApiException(int status, String message, JSONObject payload) {
            super(message);
            this.status = status;
            this.payload = payload;
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (data != null && "solvex".equals(data.getScheme()) && "auth".equals(data.getHost())) {
            sessionToken = vault.load();
            String token = sessionToken;
            if (token != null) io.execute(() -> verifySession(token));
            else setStatus("Returning from browser sign-in. Waiting for tenant verification…");
        }
    }

    @Override protected void onDestroy() {
        io.shutdownNow();
        if (drafts != null) drafts.close();
        super.onDestroy();
    }
}
