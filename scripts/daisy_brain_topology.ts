import { buildParadoxTopology, solveProblem } from '../src/brain/ParadoxNodeTopology';
import { dhCatalogCensus } from '../src/paradoxes/DhCatalogAuthority';

const command = process.argv[2];

if (command === 'describe') {
  const topology = buildParadoxTopology();
  process.stdout.write(JSON.stringify({
    schema: topology.schema,
    source_ref: topology.source_ref,
    activation_authorized: false,
    brain_activation_gate: 'INACTIVE',
    paradox_count: topology.paradox_count,
    dfrl_count: topology.dfrl_count,
    dh_count: topology.dh_count,
    node_count: topology.node_count,
    nodes: topology.nodes,
    bindings: topology.paradoxes.map((item) => ({
      id: item.id,
      family: item.family,
      name: item.name,
      domain: item.domain,
      primary_node_id: item.primary_node_id,
      binding_rule: item.binding_rule,
      identity: item.identity,
    })),
    dh_identity_conflict_ids: topology.paradoxes
      .filter((item) => item.identity && item.identity.same_identity === false)
      .map((item) => item.id),
    dh_catalog: dhCatalogCensus(),
  }));
} else if (command === 'solve') {
  const problem = process.argv.slice(3).join(' ').trim();
  const result = await solveProblem(problem, { runSolver: true, executeNodes: true });
  process.stdout.write(JSON.stringify(result));
} else {
  process.stderr.write('usage: daisy_brain_topology.ts describe|solve <problem>\n');
  process.exit(2);
}
