import docs from '@shared/i18n/languages/en/docs';
import { COMMANDS } from '../headless/commands';
import { AppSession } from '../mcp/app/session';
import { appServerTools } from '../mcp/app/tools';
import { MCP_TOOLS } from '../mcp/tools';
import { headlessPages } from './headless-pages';
import { pageHeadings } from './page';
import { renderText } from './text';

const [commands, tools] = headlessPages('en', docs.page.headless, []);

test('every command and example is on the reference page and the command can be found by name', () => {
  const headings = pageHeadings(commands.page.body).map(({ id }) => id);
  const rendered = renderText(commands.page);
  for (const command of COMMANDS) {
    expect(headings).toContain(command.name);
    expect(commands.search).toContainEqual(
      expect.objectContaining({ address: `${commands.page.address}#${command.name}` })
    );
    for (const option of command.options) expect(rendered).toContain(`--${option.name}`);
    for (const example of command.examples) expect(rendered).toContain(example.line);
  }
});

test('every tool of either server has a heading, search result and schema fields', () => {
  const headings = pageHeadings(tools.page.body).map(({ id }) => id);
  const rendered = renderText(tools.page);
  for (const tool of [...MCP_TOOLS, ...appServerTools(new AppSession())]) {
    expect(headings).toContain(tool.name);
    expect(tools.search).toContainEqual(
      expect.objectContaining({ address: `${tools.page.address}#${tool.name}` })
    );
    for (const schema of [tool.inputSchema(), tool.outputSchema()]) {
      for (const name of Object.keys(schema.properties ?? {})) expect(rendered).toContain(name);
    }
  }
});
