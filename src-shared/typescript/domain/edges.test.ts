import {
  canReach,
  connect,
  connectedNodes,
  disconnectReceiver,
  disconnectTransmitter,
  Edge,
  edgeKeyOf,
  edgesByNode,
  edgesByReceiver,
  getNodeLoops,
  indexEdges,
  portKey,
  PortRef,
  removeNode,
  removePorts,
  sourceOf,
  topologicalOrder,
  wouldCreateLoop,
} from './edges';

/** "node:port" -> PortRef (test shorthand only) */
function ref(text: string): PortRef {
  const [node, port] = text.split(':');
  return { node, port };
}

function edge(from: string, to: string): Edge {
  return { from: ref(from), to: ref(to) };
}

/** Build edges with `connect`, as the store does */
function build(...pairs: [string, string][]): Edge[] {
  return pairs.reduce<Edge[]>((edges, [from, to]) => connect(edges, ref(from), ref(to)), []);
}

/** Every receiver port has at most one edge */
function receiversAreUnique(edges: readonly Edge[]): boolean {
  return new Set(edges.map(e => portKey(e.to))).size === edges.length;
}

describe('portKey', () => {
  it('builds one key per port', () => {
    expect(portKey(ref('a:output'))).toBe('a::output');
    expect(portKey(ref('a:output'))).not.toBe(portKey(ref('a:input')));
    expect(portKey(ref('a:output'))).not.toBe(portKey(ref('b:output')));
  });
});

describe('several edges into one port, from a document', () => {
  const edges = [
    edge('a:output', 'x:input'),
    edge('b:output', 'x:input'),
    edge('b:output', 'x:input'),
    edge('a:output', 'y:input'),
  ];

  it('have a key each, and the first one is the port’s', () => {
    const keys = edges.map(e => edgeKeyOf(edges, e));
    expect(new Set(keys).size).toBe(edges.length);
    expect(keys[0]).toBe(portKey(ref('x:input')));
    expect(keys[3]).toBe(portKey(ref('y:input')));
    expect(sourceOf(edges, ref('x:input'))).toEqual(ref('a:output'));
  });

  it('one is removed by its source, the others stay', () => {
    expect(disconnectReceiver(edges, ref('x:input'), ref('a:output'))).toEqual(edges.slice(1));
    expect(disconnectReceiver(edges, ref('x:input'))).toEqual(edges.slice(3));
  });
});

describe('connect', () => {
  it('adds an edge, without changing the given list', () => {
    const before: Edge[] = [];
    const after = connect(before, ref('n:output'), ref('m:input'));
    expect(after).toEqual([edge('n:output', 'm:input')]);
    expect(before).toEqual([]);
  });

  it("replaces the receiver's existing edge: a receiver never has two edges", () => {
    const edges = build(['a:output', 'm:input'], ['b:output', 'm:input']);
    expect(edges).toEqual([edge('b:output', 'm:input')]);
    expect(receiversAreUnique(edges)).toBe(true);
  });

  it('lets a transmitter feed several receivers', () => {
    const edges = build(['n:output', 'a:input-a'], ['n:output', 'b:input-a']);
    expect(edges).toHaveLength(2);
  });

  it('returns the same list when the edge already exists', () => {
    const edges = build(['n:output', 'm:input']);
    expect(connect(edges, ref('n:output'), ref('m:input'))).toBe(edges);
  });

  it('copies the port refs it is given', () => {
    const from = ref('n:output');
    const [added] = connect([], from, ref('m:input'));
    from.port = 'changed';
    expect(added.from).toEqual(ref('n:output'));
  });

  it('keeps receivers unique over any sequence of connections', () => {
    const transmitters = ['a:output', 'b:output', 'c:output'];
    const receivers = ['x:input-a', 'x:input-b', 'y:input'];
    let edges: Edge[] = [];
    for (let i = 0; i < 40; i++) {
      edges = connect(edges, ref(transmitters[(i * 7) % 3]), ref(receivers[(i * 5) % 3]));
      expect(receiversAreUnique(edges)).toBe(true);
    }
    expect(edges).toHaveLength(3);
  });
});

describe('disconnecting', () => {
  const edges = build(
    ['n:output', 'a:input-a'],
    ['n:output', 'b:input-a'],
    ['n:mapper-a', 'map:input-mapper'],
    ['a:output', 'b:input-b']
  );

  it('disconnectReceiver removes the edge of one receiver', () => {
    expect(disconnectReceiver(edges, ref('b:input-a'))).toEqual([
      edge('n:output', 'a:input-a'),
      edge('n:mapper-a', 'map:input-mapper'),
      edge('a:output', 'b:input-b'),
    ]);
  });

  it('disconnectTransmitter removes every edge from one port', () => {
    expect(disconnectTransmitter(edges, ref('n:output'))).toEqual([
      edge('n:mapper-a', 'map:input-mapper'),
      edge('a:output', 'b:input-b'),
    ]);
  });

  it('returns the same list when there is nothing to remove', () => {
    expect(disconnectReceiver(edges, ref('m:input'))).toBe(edges);
    expect(disconnectTransmitter(edges, ref('m:output'))).toBe(edges);
  });
});

describe('removeNode', () => {
  it('removes all edges of the node, on both ends', () => {
    const edges = build(
      ['n:output', 'a:input-a'],
      ['a:output', 'm:input'],
      ['a:output', 'b:input-a'],
      ['n:output', 'b:input-b']
    );
    const after = removeNode(edges, 'a');
    expect(after).toEqual([edge('n:output', 'b:input-b')]);
    expect(after.some(e => e.from.node === 'a' || e.to.node === 'a')).toBe(false);
  });
});

describe('removePorts', () => {
  it('shrinking an input count removes the edges of the removed inputs only', () => {
    // AND with 4 inputs, lowered to 2: input-c and input-d go
    const edges = build(
      ['n1:output', 'and:input-a'],
      ['n2:output', 'and:input-b'],
      ['n3:output', 'and:input-c'],
      ['n4:output', 'and:input-d'],
      ['and:output', 'm:input']
    );
    const kept = new Set(['input-a', 'input-b', 'output']);
    expect(removePorts(edges, 'and', port => kept.has(port))).toEqual([
      edge('n1:output', 'and:input-a'),
      edge('n2:output', 'and:input-b'),
      edge('and:output', 'm:input'),
    ]);
  });

  it('deselecting an Integer Words word removes the edges of its port', () => {
    const edges = build(
      ['n:output', 'words:input'],
      ['words:output-32-1', 'm1:input'],
      ['words:output-32-1', 'm2:input'],
      ['words:output-8-0', 'm3:input']
    );
    expect(removePorts(edges, 'words', port => port !== 'output-32-1')).toEqual([
      edge('n:output', 'words:input'),
      edge('words:output-8-0', 'm3:input'),
    ]);
  });

  it("only touches the given node's ports", () => {
    const edges = build(['a:output', 'b:output-32-1']);
    expect(removePorts(edges, 'a', port => port !== 'output-32-1')).toBe(edges);
  });
});

describe('connectedNodes', () => {
  const nodes = ['d', 'c', 'b', 'a', 'x', 'y', 'alone'].map(id => ({ id }));
  const tree = build(['a:output', 'b:input'], ['a:output', 'c:input'], ['c:output', 'd:input']);
  const two = [...tree, edge('x:output', 'y:input')];

  it('takes a whole tree from any node of it, against its wires too, in the nodes’ order', () => {
    for (const id of ['a', 'b', 'c', 'd'])
      expect(connectedNodes(nodes, two, [id])).toEqual(['d', 'c', 'b', 'a']);
  });

  it('ends in a cycle through reroutes', () => {
    const cycle = [
      edge('a:out', 'b:in'),
      edge('b:out', 'c:in'),
      edge('c:out', 'a:in'),
      edge('d:out', 'd:in'),
    ];
    expect(connectedNodes(nodes, cycle, ['b'])).toEqual(['c', 'b', 'a']);
    expect(connectedNodes(nodes, cycle, ['d'])).toEqual(['d']);
  });

  it('from several: the tree of each, and those that have no wire', () => {
    expect(connectedNodes(nodes, two, ['y'])).toEqual(['x', 'y']);
    expect(connectedNodes(nodes, two, ['alone', 'y', 'b'])).toEqual([
      ...['d', 'c', 'b', 'a', 'x', 'y', 'alone'],
    ]);
    expect(connectedNodes(nodes, two, ['alone'])).toEqual(['alone']);
  });

  it('leaves out a wire’s end that is no node of the sheet', () => {
    expect(connectedNodes(nodes, [edge('gone:out', 'a:in')], ['a'])).toEqual(['a']);
  });
});

describe('loops', () => {
  const chain = build(['a:output', 'b:input-a'], ['b:output', 'c:input-a']);

  it('wouldCreateLoop: refuses closing a loop, directly or through other nodes', () => {
    expect(wouldCreateLoop(chain, ref('b:output'), ref('a:input-a'))).toBe(true);
    expect(wouldCreateLoop(chain, ref('c:output'), ref('a:input-a'))).toBe(true);
  });

  it('wouldCreateLoop: refuses a node feeding itself', () => {
    expect(wouldCreateLoop(chain, ref('a:output'), ref('a:input-b'))).toBe(true);
  });

  it('wouldCreateLoop: allows links that close no loop', () => {
    expect(wouldCreateLoop(chain, ref('a:output'), ref('c:input-b'))).toBe(false);
    expect(wouldCreateLoop(chain, ref('d:output'), ref('a:input-b'))).toBe(false);
  });

  it('canReach follows edges from transmitter to receiver only', () => {
    expect(canReach(chain, 'a', 'c')).toBe(true);
    expect(canReach(chain, 'c', 'a')).toBe(false);
  });

  it('getNodeLoops groups the nodes of each loop, including self loops', () => {
    const edges = [
      edge('a:output', 'b:input-a'),
      edge('b:output', 'a:input-b'),
      edge('c:output', 'c:input-a'),
      edge('a:output', 'd:input'),
    ];
    const loops = getNodeLoops(edges);
    expect([...loops.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(loops.get('a')).toBe(loops.get('b'));
    expect(loops.get('c')).not.toBe(loops.get('a'));
  });
});

describe('topologicalOrder', () => {
  it('puts every node after the nodes that feed it', () => {
    const edges = build(
      ['c:output', 'b:input-a'],
      ['b:output', 'a:input-a'],
      ['c:output', 'a:input-b']
    );
    expect(topologicalOrder(['a', 'b', 'c', 'd'], edges)).toEqual(['c', 'd', 'b', 'a']);
  });

  it('includes the nodes of a loop and what they feed', () => {
    const edges = [
      edge('a:output', 'b:input-a'),
      edge('b:output', 'a:input-a'),
      edge('b:output', 'm:input'),
      edge('n:output', 'a:input-b'),
    ];
    const order = topologicalOrder(['m', 'a', 'b', 'n'], edges);
    expect([...order].sort()).toEqual(['a', 'b', 'm', 'n']);
    expect(order.indexOf('n')).toBeLessThan(order.indexOf('a'));
    expect(order.indexOf('b')).toBeLessThan(order.indexOf('m'));
  });

  it('ignores edges of nodes it is not given', () => {
    expect(topologicalOrder(['a'], build(['gone:output', 'a:input-a']))).toEqual(['a']);
  });
});

describe('indexes', () => {
  const edges = build(
    ['n:output', 'a:input-a'],
    ['n:output', 'b:input-a'],
    ['a:output', 'b:input-b']
  );

  it('edgesByReceiver: the edge of each connected receiver', () => {
    const byReceiver = edgesByReceiver(edges);
    expect(byReceiver.size).toBe(3);
    expect(byReceiver.get(portKey(ref('b:input-b')))).toEqual(edge('a:output', 'b:input-b'));
    expect(byReceiver.has(portKey(ref('a:output')))).toBe(false);
    expect(sourceOf(edges, ref('a:input-a'))).toEqual(ref('n:output'));
    expect(sourceOf(edges, ref('a:input-b'))).toBeUndefined();
  });

  it('edgesByNode: every edge of a node, on either end', () => {
    const byNode = edgesByNode(edges);
    expect(byNode.get('n')).toHaveLength(2);
    expect(byNode.get('a')).toEqual([edge('n:output', 'a:input-a'), edge('a:output', 'b:input-b')]);
    expect(byNode.get('b')).toHaveLength(2);
  });

  it('are built once per edge list', () => {
    expect(indexEdges(edges)).toBe(indexEdges(edges));
    expect(indexEdges([...edges])).not.toBe(indexEdges(edges));
  });
});
