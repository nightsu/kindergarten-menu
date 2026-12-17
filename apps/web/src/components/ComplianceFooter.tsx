import type { ComplianceConfig } from '@kabu-menu/shared';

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
    <footer className="mt-10 border-t border-line py-5 font-mono text-[12px] leading-relaxed text-muted">
      <div className="flex flex-col items-center justify-center gap-2 sm:flex-row sm:gap-5">
        {hasIcp ? (
          <a
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-accent"
          >
            {compliance.icpNumber}
          </a>
        ) : null}

        {hasPsb ? (
          <a
            href={psbHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 hover:text-accent"
          >
            <svg
              width="14"
              height="16"
              viewBox="0 0 14 16"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <path
                d="M7 1L12.5 3V7.6C12.5 11.1 10.1 13.9 7 15C3.9 13.9 1.5 11.1 1.5 7.6V3L7 1Z"
                stroke="currentColor"
                strokeWidth="1.2"
                fill="#edf4ee"
              />
              <circle cx="7" cy="7.5" r="2.2" fill="#ae4613" />
            </svg>
            <span>{compliance.psbNumber}</span>
          </a>
        ) : null}
      </div>
    </footer>
  );
}
