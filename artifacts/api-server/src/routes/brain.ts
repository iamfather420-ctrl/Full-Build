import { Router } from "express";
import { db, daisyBrainTable, vaultBridgeTable, deliveryArtifactsTable, outreachLogTable } from "@workspace/db";
import { count, sql } from "drizzle-orm";

const router = Router();

router.post("/brain/chat", (_req, res) => {
  res.status(410).json({
    success: false,
    status: "GONE",
    code: "CANNED_DAISY_RESPONDER_REMOVED",
    message: "The canned keyword Daisy responder was removed. Use the first-party Kinetic Daisy routes.",
  });
});

router.get("/brain/stats", async (req, res) => {
  try {
    const [brainCount] = await db.select({ count: count() }).from(daisyBrainTable);
    const [bridgeCount] = await db.select({ count: count() }).from(vaultBridgeTable);
    const [artifactCount] = await db.select({ count: count() }).from(deliveryArtifactsTable);
    const [outreachCount] = await db.select({ count: count() }).from(outreachLogTable);

    const resolutionTypes = await db
      .select({ type: daisyBrainTable.resolutionType, count: count() })
      .from(daisyBrainTable)
      .groupBy(daisyBrainTable.resolutionType)
      .orderBy(sql`count(*) desc`);

    res.json({
      brain: brainCount?.count ?? 0,
      vault_bridge: bridgeCount?.count ?? 0,
      artifacts: artifactCount?.count ?? 0,
      outreach: outreachCount?.count ?? 0,
      resolution_types: resolutionTypes,
    });
  } catch (err: any) {
    req.log.error({ err }, "brain/stats error");
    res.status(500).json({ error: err.message });
  }
});

export default router;
