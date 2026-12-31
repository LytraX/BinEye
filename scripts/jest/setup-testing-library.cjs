/**
 * How long `waitFor` and `findBy…` wait (jest.config.ts's setupFilesAfterEnv). The library gives up
 * after one second, which a busy machine takes with nothing wrong. Below `testTimeout`, so that a
 * wait in vain fails with what it waited for.
 *
 * From `@testing-library/dom`, whose settings React's Testing Library uses: that one would bring
 * React into every test.
 */
const { configure } = require('@testing-library/dom');

configure({ asyncUtilTimeout: 20_000 });
