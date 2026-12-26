package com.uarefake.solvex;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

public final class DraftStore extends SQLiteOpenHelper {
    private static final String DB_NAME = "solvex-mobile.db";
    private static final int DB_VERSION = 1;

    public static final class Attachment {
        public final String fileName;
        public final String path;
        public final String contentType;
        public final long sizeBytes;

        public Attachment(String fileName, String path, String contentType, long sizeBytes) {
            this.fileName = fileName;
            this.path = path;
            this.contentType = contentType;
            this.sizeBytes = sizeBytes;
        }

        JSONObject toJson() throws Exception {
            JSONObject value = new JSONObject();
            value.put("fileName", fileName);
            value.put("path", path);
            value.put("contentType", contentType);
            value.put("sizeBytes", sizeBytes);
            return value;
        }

        static Attachment fromJson(JSONObject value) {
            return new Attachment(value.optString("fileName"), value.optString("path"),
                    value.optString("contentType", "application/octet-stream"), value.optLong("sizeBytes"));
        }
    }

    public static final class Draft {
        public String id = UUID.randomUUID().toString();
        public String title = "";
        public String industry = "";
        public String description = "";
        public String expectedOutcome = "";
        public String constraintsJson = "[]";
        public final ArrayList<Attachment> attachments = new ArrayList<>();
        public String status = "LOCAL_DRAFT";
        public String problemId = "";
        public String jobId = "";
        public long updatedAt = System.currentTimeMillis();
    }

    public DraftStore(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE drafts (" +
                "id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL, industry TEXT NOT NULL, " +
                "description TEXT NOT NULL, expected_outcome TEXT NOT NULL, constraints_json TEXT NOT NULL, " +
                "attachments_json TEXT NOT NULL, status TEXT NOT NULL, problem_id TEXT NOT NULL, " +
                "job_id TEXT NOT NULL, updated_at INTEGER NOT NULL)");
        db.execSQL("CREATE INDEX drafts_updated_at_idx ON drafts(updated_at DESC)");
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        if (oldVersion < 1) onCreate(db);
    }

    public synchronized void save(Draft draft) {
        draft.updatedAt = System.currentTimeMillis();
        JSONArray attachments = new JSONArray();
        try {
            for (Attachment item : draft.attachments) attachments.put(item.toJson());
        } catch (Exception error) {
            throw new IllegalStateException("Could not serialize local attachment metadata.", error);
        }
        ContentValues values = new ContentValues();
        values.put("id", draft.id);
        values.put("title", draft.title);
        values.put("industry", draft.industry);
        values.put("description", draft.description);
        values.put("expected_outcome", draft.expectedOutcome);
        values.put("constraints_json", draft.constraintsJson);
        values.put("attachments_json", attachments.toString());
        values.put("status", draft.status);
        values.put("problem_id", draft.problemId);
        values.put("job_id", draft.jobId);
        values.put("updated_at", draft.updatedAt);
        getWritableDatabase().insertWithOnConflict("drafts", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    public synchronized void updateState(String id, String status, String problemId, String jobId) {
        ContentValues values = new ContentValues();
        values.put("status", status);
        values.put("problem_id", problemId == null ? "" : problemId);
        values.put("job_id", jobId == null ? "" : jobId);
        values.put("updated_at", System.currentTimeMillis());
        getWritableDatabase().update("drafts", values, "id=?", new String[]{id});
    }

    public synchronized Draft get(String id) {
        try (Cursor cursor = getReadableDatabase().query("drafts", null, "id=?", new String[]{id},
                null, null, null, "1")) {
            return cursor.moveToFirst() ? fromCursor(cursor) : null;
        }
    }

    public synchronized List<Draft> list() {
        ArrayList<Draft> result = new ArrayList<>();
        try (Cursor cursor = getReadableDatabase().query("drafts", null, null, null,
                null, null, "updated_at DESC", "30")) {
            while (cursor.moveToNext()) result.add(fromCursor(cursor));
        }
        return result;
    }

    private Draft fromCursor(Cursor cursor) {
        Draft draft = new Draft();
        draft.id = cursor.getString(cursor.getColumnIndexOrThrow("id"));
        draft.title = cursor.getString(cursor.getColumnIndexOrThrow("title"));
        draft.industry = cursor.getString(cursor.getColumnIndexOrThrow("industry"));
        draft.description = cursor.getString(cursor.getColumnIndexOrThrow("description"));
        draft.expectedOutcome = cursor.getString(cursor.getColumnIndexOrThrow("expected_outcome"));
        draft.constraintsJson = cursor.getString(cursor.getColumnIndexOrThrow("constraints_json"));
        draft.status = cursor.getString(cursor.getColumnIndexOrThrow("status"));
        draft.problemId = cursor.getString(cursor.getColumnIndexOrThrow("problem_id"));
        draft.jobId = cursor.getString(cursor.getColumnIndexOrThrow("job_id"));
        draft.updatedAt = cursor.getLong(cursor.getColumnIndexOrThrow("updated_at"));
        try {
            JSONArray array = new JSONArray(cursor.getString(cursor.getColumnIndexOrThrow("attachments_json")));
            for (int i = 0; i < array.length(); i++) draft.attachments.add(Attachment.fromJson(array.getJSONObject(i)));
        } catch (Exception ignored) {
            // A malformed attachment index never prevents local draft recovery.
        }
        return draft;
    }
}
