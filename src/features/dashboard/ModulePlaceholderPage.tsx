import { Badge, Button, Card } from '@/components/ui';
import { MODULES, type ModuleId } from './modules';

/** Honest placeholder for modules that are not built yet: no sample data, no active controls. */
export function ModulePlaceholderPage({ moduleId }: { moduleId: ModuleId }) {
  const module = MODULES.find((candidate) => candidate.id === moduleId);
  if (!module) return null;
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <module.icon aria-hidden="true" size={24} className="text-accent" />
        <h1 className="text-2xl font-semibold">{module.label}</h1>
        <Badge tone="warning">Planned – Phase 2</Badge>
      </div>
      <Card>
        <p>{module.description}</p>
        <p className="mt-3 text-sm text-muted">
          This module is not built yet. Its data model and validation are in place, but there is no interface and no sample
          content is shown.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <Button disabled aria-describedby="planned-note">
            New item
          </Button>
          <span id="planned-note" className="text-sm text-muted">
            Available in Phase 2.
          </span>
        </div>
      </Card>
    </div>
  );
}
