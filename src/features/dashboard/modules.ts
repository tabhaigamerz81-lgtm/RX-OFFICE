import {
  Calendar,
  CalendarDays,
  FileText,
  FolderKanban,
  Lightbulb,
  Repeat,
  Settings,
  StickyNote,
  Table,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';

export type ModuleId =
  | 'thoughts'
  | 'notes'
  | 'routine'
  | 'planner'
  | 'tables'
  | 'documents'
  | 'projects'
  | 'progress'
  | 'calendar'
  | 'settings';

export interface ModuleDef {
  id: ModuleId;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Phase 1 ships Settings only. Every other module shows a "Planned – Phase 2" placeholder. */
  available: boolean;
}

export const MODULES: readonly ModuleDef[] = [
  { id: 'thoughts', label: 'My Thoughts', description: 'Capture quick ideas and fleeting thoughts.', icon: Lightbulb, available: false },
  { id: 'notes', label: 'My Notes', description: 'Write and organise notes.', icon: StickyNote, available: false },
  { id: 'routine', label: 'My Routine', description: 'Recurring routines and daily checklists.', icon: Repeat, available: false },
  { id: 'planner', label: 'My Planner', description: 'Plan your days and weeks.', icon: Calendar, available: false },
  { id: 'tables', label: 'My Tables', description: 'Structured tables for lists and records.', icon: Table, available: false },
  { id: 'documents', label: 'My Documents', description: 'Documents you write and keep.', icon: FileText, available: false },
  { id: 'projects', label: 'My Projects', description: 'Track projects and their status.', icon: FolderKanban, available: false },
  { id: 'progress', label: 'My Progress', description: 'Measure progress over time.', icon: TrendingUp, available: false },
  { id: 'calendar', label: 'Calendar', description: 'See your schedule in one place.', icon: CalendarDays, available: false },
  { id: 'settings', label: 'Settings', description: 'Theme, accent colour, profile and sync.', icon: Settings, available: true },
];

export const modulePath = (module: ModuleDef): string => `/${module.id}`;

export function moduleForPath(pathname: string): ModuleDef | undefined {
  const id = pathname.split('/')[1];
  return MODULES.find((module) => module.id === id);
}
