import {
  Strategy,
  type SectionReport as SectionReportMessage,
} from '@/gen/services/grpc/workspace/v1/workspace/workspace_service_pb'
import { workspaceClient } from './grpc/clients'

export type WorkspaceStrategy = 'merge' | 'replace'

export interface SectionInfo {
  key: string
  title: string
  count: number
}

/** A remark about one item of a section, or about the section when `item` is empty. */
export interface Note {
  item: string
  text: string
}

/** What an import does, or did, to one section; items go by their name or pattern. */
export interface SectionReport {
  key: string
  added: string[]
  changed: string[]
  unchanged: string[]
  deleted: string[]
  skipped: Note[]
  warnings: Note[]
  /** Why the file cannot be imported as it is. */
  problems: Note[]
  /** What did not work out after everything was saved; only an import has it. */
  unfinished: Note[]
  /** The file has a section this natscope does not know. */
  unknown: boolean
}

export interface ImportPreview {
  reports: SectionReport[]
  /** Every section in the file, the ones left out of the preview included. */
  fileSections: string[]
  /** Stands for exactly these reports; an import that names it does what they say or nothing. */
  planId: string
}

function toStrategy(s: WorkspaceStrategy): Strategy {
  return s === 'replace' ? Strategy.REPLACE : Strategy.MERGE
}

/** List the exportable sections with their current item counts. */
export async function listSections(): Promise<SectionInfo[]> {
  const res = await workspaceClient.listSections({})
  return res.sections.map((s) => ({ key: s.key, title: s.title, count: s.count }))
}

/** Export the selected sections; returns the workspace file bytes. */
export async function exportWorkspace(keys: string[]): Promise<Uint8Array<ArrayBuffer>> {
  const res = await workspaceClient.exportWorkspace({ sectionKeys: keys })
  // Fresh ArrayBuffer-backed view to satisfy Blob/Uint8Array typings.
  return new Uint8Array(res.payload)
}

/** Tells what an import of the sections would do; no keys stand for every section in the file. */
export async function validateWorkspace(
  payload: Uint8Array<ArrayBuffer>,
  keys: string[],
  strategy: WorkspaceStrategy,
): Promise<ImportPreview> {
  const res = await workspaceClient.validateWorkspace({ payload, sectionKeys: keys, strategy: toStrategy(strategy) })
  return { reports: res.reports.map(reportFromProto), fileSections: res.fileSections, planId: res.planId }
}

/** Imports the sections as the preview `planId` says, all of them or nothing. */
export async function importWorkspace(
  payload: Uint8Array<ArrayBuffer>,
  keys: string[],
  strategy: WorkspaceStrategy,
  planId: string,
): Promise<SectionReport[]> {
  const res = await workspaceClient.importWorkspace({ payload, sectionKeys: keys, strategy: toStrategy(strategy), planId })
  return res.reports.map(reportFromProto)
}

function reportFromProto(r: SectionReportMessage): SectionReport {
  const notes = (list: Note[]) => list.map(({ item, text }) => ({ item, text }))
  return {
    key: r.key,
    added: r.added,
    changed: r.changed,
    unchanged: r.unchanged,
    deleted: r.deleted,
    skipped: notes(r.skipped),
    warnings: notes(r.warnings),
    problems: notes(r.problems),
    unfinished: notes(r.unfinished),
    unknown: r.unknown,
  }
}
