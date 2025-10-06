import appAbout from '@root/docs/en/app/about.md?raw';
import toolWordsAbout from '@root/docs/en/app/tools/words/about.md?raw';
import pkg from '@root/package.json';
import Markdown from 'marked-react';
import styles from './welcome.module.scss';
import { Button } from '@mui/joy';
import { Link } from 'react-router';

export function Welcome() {
  return (
    <div className={styles.container}>
      <h1>{pkg.displayName}</h1>
      <p className={styles.version}>{pkg.version}</p>
      <div className={styles.content}>
        <Markdown>{appAbout}</Markdown>
        <Markdown openLinksInNewTab={false}>{toolWordsAbout}</Markdown>
        <Button component={Link} to="/tools/words" variant="solid" color="primary">
          Open Words Tool
        </Button>
      </div>
    </div>
  );
}
