/**
 * A store's value is read with a function that is a new one at each render: React needs it to see
 * what changed while a tool was hidden (src-app/utils/store/shown-value.ts, which this keeps to).
 * A zustand store is known by its type, whatever its hook is called.
 */
const MESSAGE =
  'Read the same way at each render, this keeps an old value after its tool was hidden: useSnapshot or useSelected of @utils/store/shown-value, or an inline (state => …).';

const nameOf = node =>
  node.type === 'Identifier' ? node.name : node.type === 'MemberExpression' && node.property.name;

const isNew = reader =>
  reader?.type === 'ArrowFunctionExpression' ||
  reader?.type === 'FunctionExpression' ||
  (reader?.type === 'CallExpression' && nameOf(reader.callee) === 'useShallow');

const newReader = {
  meta: { type: 'problem', schema: [], messages: { same: MESSAGE } },
  create(context) {
    const { getTypeAtLocation } = context.sourceCode.parserServices;
    const isStore = callee => {
      const type = getTypeAtLocation(callee);
      return !!type.getProperty('getState') && !!type.getProperty('subscribe');
    };
    return {
      CallExpression({ callee, arguments: given }) {
        const name = nameOf(callee);
        if (!/^use[A-Z]/.test(name || '')) return;
        const isSame =
          name === 'useSyncExternalStore' ||
          (name === 'useStore' ? !isNew(given[1]) : isStore(callee) && !isNew(given[0]));
        if (isSame) context.report({ node: callee, messageId: 'same' });
      },
    };
  },
};

export default { rules: { 'new-reader': newReader } };
