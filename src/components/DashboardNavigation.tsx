import type { MouseEvent, ReactNode } from "react";
import { VIEW_GROUPS, viewGroup, viewHref, type View } from "../lib/appNavigation";

type Navigate = (view: View) => void;

export function ViewLink({ view, onNavigate, current, children }: {
  view: View;
  onNavigate: Navigate;
  current?: "page" | true;
  children: ReactNode;
}) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onNavigate(view);
  };
  return <a href={viewHref(view)} onClick={follow} aria-current={current}>{children}</a>;
}

export function DashboardNavigation({ view, standalone, teams, onNavigate }: {
  view: View;
  standalone: boolean;
  teams: boolean;
  onNavigate: Navigate;
}) {
  const group = viewGroup(view);
  return (
    <div className="dashboard-nav">
      {!standalone && (
        <nav className="dashboard-nav-groups" aria-label="Dashboard sections">
          {VIEW_GROUPS.map(item => (
            <ViewLink key={item.label} view={item === group ? view : item.views[0].id} onNavigate={onNavigate} current={item === group || undefined}>
              {item.label}
            </ViewLink>
          ))}
        </nav>
      )}
      <nav className="dashboard-nav-views" aria-label={group.label}>
        {group.views.map(item => (
          <ViewLink key={item.id} view={item.id} onNavigate={onNavigate} current={item.id === view ? "page" : undefined}>
            {teams && item.id === "overview" ? "Teams" : item.label}
          </ViewLink>
        ))}
      </nav>
    </div>
  );
}
