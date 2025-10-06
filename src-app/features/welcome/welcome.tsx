import { ReactNode } from 'react';
import { Link as RouterLink } from 'react-router';
import { Button, Link } from '@mui/joy';
import Markdown from 'marked-react';
import toolWordsAbout from '@root/docs/en/app/tools/words/about.md?raw';
import appAbout from '@root/docs/en/app/about.md?raw';
import pkg from '@root/package.json';
import styles from './welcome.module.scss';

export function Welcome() {
  const renderer = () => ({
    link: (href: string, text: ReactNode) => (
      <Link
        key={`welcome-link-${href}`}
        component={RouterLink}
        to={href}
        sx={{ fontSize: 'inherit' }}
      >
        {text}
      </Link>
    ),
  });

  return (
    <div className={styles.container}>
      <article>
        <h1>{pkg.displayName}</h1>
        <p className={styles.version}>{pkg.version}</p>
        <div className={styles.content}>
          <Markdown>{appAbout}</Markdown>
          <Markdown openLinksInNewTab={false} renderer={renderer()}>
            {toolWordsAbout}
          </Markdown>
          <Button component={RouterLink} to="/tools/words" variant="solid" color="primary">
            Open Words Tool
          </Button>
        </div>
      </article>
    </div>
  );
}
