import { buildParadoxTopology, solveProblem } from '../src/brain/ParadoxNodeTopology';

const command = process.argv[2];

if (command === 'describe') {
  const topology = buildParadoxTopology();
  process.stdout.write(JSON.stringify({
    schema: topology.schema,
    source_ref: topology.source_ref,
    source_sha256: topology.source_sha256,
    activation_authorized: false,
    brain_activation_gate: 'INACTIVE',
    paradox_count: topology.paradox_count,
    dfrl_count: topology.dfrl_count,
    dh_count: topology.dh_count,
    node_count: topology.node_count,
    tether_count: topology.tethers.length,
    tether_valid: topology.validation.valid,
    solution_spine: topology.solution_spine,
    nodes: topology.nodes,
    bindings: topology.paradoxes.map((item) => ({
      id: item.id,
      family: item.family,
      name: item.name,
      domain: item.domain,
      primary_node_id: item.primary_node_id,
      binding_rule: item.binding_rule,
    })),
  }));
} else if (command === 'solve') {
  const problem = process.argv.slice(3).join(' ').trim();
  const execute = process.env.DAISY_BRAIN_EXECUTE === '1';
  const result = await solveProblem(problem, { execute });
  process.stdout.write(JSON.stringify(result));
} else {
  process.stderr.write('usage: daisy_brain_topology.ts describe|solve <problem>\n');
  process.exit(2);
}
