/**
 * Minimal intake contract for this operating-design adapter.
 * Kept structural so this adapter does not depend on an unrelated solution module.
 */
interface EnvironmentalNoiseKineticProblem {
  title: string;
  description: string;
  category: string;
}

/**
 * Operating design for environmental noise and vibration management.
 * It does not record a measurement, a permit limit, or a compliance result.
 */
export function buildEnvironmentalNoiseSolution(problem: EnvironmentalNoiseKineticProblem) {
  const source = `${problem.title} ${problem.description} ${problem.category}`.toLowerCase();
  const relevant = /\b(noise|acoustic|sound)\b/.test(source)
    && /\bvibration\b/.test(source)
    && /\b(monitor|mitigation|permit|turbine|corrective)\b/.test(source);
  if (!relevant) return null;

  return {
    solutionKind: "ENVIRONMENTAL_NOISE_VIBRATION_OPERATING_DESIGN",
    recommendation: "Stand up a tenant-scoped monitoring and corrective-action design. Public reports and allegations stay labeled as such. No decibel level, vibration reading, turbine count, permit limit, or compliance status is established by this design.",
    evidenceStatus: "DESIGN_ONLY_SITE_TELEMETRY_ABSENT",
    siteCompliance: "NOT_CLAIMED",
    evidenceClasses: ["PUBLIC_REPORT", "ALLEGATION", "INSTRUMENTED_MEASUREMENT", "UNKNOWN"],
    evidenceAcquisitionPlan: [
      "Install or authorize calibrated sound-level measurement at named receptors. None is attached to this run.",
      "Record vibration velocity or acceleration at equipment skids and at the same receptors, with instrument identity and calibration date.",
      "Log equipment operating state at the same timestamps as each reading.",
      "Enter the actual permit limits and the jurisdiction that issued them. The limit registry stays empty until that document is supplied.",
      "Keep a before-and-after pair for any mitigation. Effectiveness is UNKNOWN until both measurements exist.",
    ],
    operatingPlan: [
      { step: 1, name: "Separate reports from measurements", actions: ["Store each public article, resident complaint, and lawsuit allegation with its source and the class PUBLIC_REPORT or ALLEGATION.", "Do not copy a reported turbine count or a reported wall height into the measurement ledger."], owner: "Evidence clerk", targetMetric: "Every intake item has an evidence class" },
      { step: 2, name: "Open the measurement ledger", actions: ["Create receptor, equipment, and instrument records.", "Accept a reading only with metric, value, unit, timestamp, instrument identifier, and operating state. Reject a reading that lacks any of those.", "Leave limit comparison as UNKNOWN until a permit limit for that metric and location is on file."], owner: "Environmental monitoring lead", targetMetric: "Accepted readings with complete instrument context" },
      { step: 3, name: "Correlate with operating state", actions: ["Join each accepted reading to the equipment state recorded at that time.", "If the state is missing, keep the reading and mark the correlation UNKNOWN."], owner: "Operations with monitoring lead", targetMetric: "Readings with a recorded operating state or an explicit UNKNOWN" },
      { step: 4, name: "Corrective action without a compliance claim", actions: ["Open a corrective-action case from a threshold only after a limit is on file and a reading is accepted.", "Until then, a complaint can open an investigation case, not a violation.", "Mitigation options such as barriers, equipment scheduling, and maintenance checks stay options until one is selected and measured."], owner: "Named site owner", targetMetric: "Cases with an owner and a next evidence requirement" },
      { step: 5, name: "Judge mitigation only by paired measurements", actions: ["Require a pre-change and post-change reading at the same receptor, metric, and comparable operating state.", "If either side is missing, effectiveness stays UNKNOWN.", "Do not treat a construction report as a measured reduction."], owner: "Environmental monitoring lead", targetMetric: "Mitigation actions with paired readings or UNKNOWN" },
    ],
    missingEvidence: [
      "Calibrated noise spectra",
      "Vibration measurements",
      "Equipment operating-state time series",
      "Permit limit table",
      "Meteorological context",
      "Before-and-after mitigation pairs",
    ],
    softwareSpecification: {
      product: "Noise and vibration evidence ledger",
      entities: ["receptorId", "metric", "observedValue", "unit", "equipmentState", "evidenceClass", "limitStatus"],
      rules: [
        "A public report is not an instrumented measurement.",
        "limitStatus remains UNKNOWN until the customer supplies the permit limit.",
        "No production release, no live site connection, and no payment action is included.",
      ],
    },
  };
}
