import { ShieldCheck } from 'lucide-react';
import type { ComplianceConfig } from '@kabu-menu/shared';
import styles from './ComplianceFooter.module.css';

interface ComplianceFooterProps {
  compliance: ComplianceConfig;
}

export function ComplianceFooter({ compliance }: ComplianceFooterProps) {
  const hasIcp = Boolean(compliance.icpNumber);
  const hasPsb = Boolean(compliance.psbNumber);

  if (!hasIcp && !hasPsb) {
    return null;
  }

  const psbHref = compliance.psbCode
    ? `https://beian.mps.gov.cn/#/query/webSearch?code=${encodeURIComponent(compliance.psbCode)}`
    : 'https://beian.mps.gov.cn/';

  return (
    <footer className={styles.footer}>
      <div className={styles.row}>
        {hasIcp ? (
          <a
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noopener noreferrer"
            className={styles.link}
          >
            {compliance.icpNumber}
          </a>
        ) : null}

        {hasPsb ? (
          <a
            href={psbHref}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.link}
          >
            <ShieldCheck
              size={14}
              strokeWidth={1.75}
              aria-hidden="true"
              className={styles.shield}
            />
            <span>{compliance.psbNumber}</span>
          </a>
        ) : null}
      </div>
    </footer>
  );
}
