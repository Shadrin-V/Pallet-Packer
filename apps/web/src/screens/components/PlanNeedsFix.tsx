// Plan section state: the saved plan no longer fits the current calculation rules. It is kept in
// storage (never deleted on open); the user is asked to check the draft and recalculate.
// Screen-only — printing must yield the Ladeplan document, never a placeholder.
import { useT } from '../../i18n/LocaleContext';
import { ERP_STEP_ANCHORS } from '../../erp/ErpSteps';

export function PlanNeedsFix() {
  const tt = useT();
  return (
    <section
      aria-label={tt('ladeplan.title')}
      data-testid="plan-needs-fix"
      className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6 print:hidden"
    >
      <div className="rounded-card border border-dashed border-line-strong bg-card px-6 py-14 text-center shadow-card">
        <div className="text-label uppercase tracking-wider text-faint">{tt('ladeplan.title')}</div>
        <p className="mx-auto mt-2 max-w-md text-body text-muted">{tt('ladeplan.needsFix.hint')}</p>
        <a href={`#${ERP_STEP_ANCHORS.setup}`} className="mt-4 inline-block text-body font-semibold underline">
          {tt('ladeplan.needsFix.toSetup')}
        </a>
      </div>
    </section>
  );
}
