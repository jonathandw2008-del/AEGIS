import { Compass } from 'lucide-react';
import { LinkButton, Logo } from '@/components/common';

export default function NotFound({ inDashboard }: { inDashboard?: boolean }) {
  return (
    <div className={`grid place-items-center px-6 text-center ${inDashboard ? 'py-24' : 'min-h-dvh grid-bg'}`}>
      <div>
        {!inDashboard && <div className="mb-10 flex justify-center"><Logo /></div>}
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-brand/10 text-brand ring-1 ring-brand/25"><Compass className="size-6" /></div>
        <p className="mono mt-6 text-xs text-brand">ERROR 404 · COORDINATES NOT FOUND</p>
        <h1 className="mt-2 text-3xl font-bold text-fg">This location is off the map</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-fg-muted">The page you requested does not exist in the AEGIS demo.</p>
        <div className="mt-6 flex justify-center gap-2">
          <LinkButton to="/dashboard">Command Centre</LinkButton>
          <LinkButton to="/" variant="secondary">Home</LinkButton>
        </div>
      </div>
    </div>
  );
}
