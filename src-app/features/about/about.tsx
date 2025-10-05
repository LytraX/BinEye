import { useNavigate } from 'react-router';
import { SurfaceCloseButton } from '@ui/surface-close-button';
import about from '@root/docs/en/app/about.md?raw';
import pkg from '@root/package.json';
import Markdown from 'marked-react';
import styles from './about.module.scss';

export function About() {
  const navigate = useNavigate();

  const handleClose = () => {
    void navigate(-1);
  };

  return (
    <div className={styles.container}>
      <SurfaceCloseButton onAction={handleClose} />
      <h1>{pkg.displayName}</h1>
      <p className={styles.version}>{pkg.version}</p>
      <div className={styles.content}>
        <Markdown>{about}</Markdown>
      </div>
    </div>
  );
}
