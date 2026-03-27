import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
} from 'firebase/firestore'
import { isFirebaseConfigured, ensureSignedIn, getFirebase } from './firebase'

const STORAGE_KEY = 'notebook-projects'
const MIGRATION_FLAG = 'notebook-migrated-to-firestore'

export interface ProjectData {
  id: string
  name: string
  notebooks: unknown[]
  createdAt: number
}

function loadFromLocalStorage(): unknown[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function saveToLocalStorage(projects: unknown[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(projects))
  } catch {
    console.warn('Không thể lưu vào localStorage')
  }
}

async function getProjectsRef() {
  const uid = await ensureSignedIn()
  if (!uid) throw new Error('Không thể đăng nhập')
  const { db } = getFirebase()
  if (!db) throw new Error('Firestore chưa khởi tạo')
  return collection(db, 'users', uid, 'projects')
}

export async function loadProjects(
  migrateOldProject: (old: Record<string, unknown>) => unknown
): Promise<{ projects: unknown[]; source: 'firebase' | 'local'; authRequired?: boolean }> {
  if (isFirebaseConfigured()) {
    try {
      const uid = await ensureSignedIn()
      if (!uid) return { projects: [], source: 'firebase', authRequired: true }

      const projectsRef = await getProjectsRef()
      const q = query(projectsRef, orderBy('createdAt', 'desc'))
      const snap = await getDocs(q)

      if (!snap.empty) {
        const projects = snap.docs.map((d) => {
          const data = d.data()
          return migrateOldProject({ id: d.id, ...data } as Record<string, unknown>)
        })
        saveToLocalStorage(projects)
        return { projects, source: 'firebase' }
      }

      if (uid) {
        const { db } = getFirebase()
        if (db) {
          const oldRef = doc(db, 'users', uid, 'data', 'projects')
          const oldSnap = await getDoc(oldRef)
          if (oldSnap.exists()) {
            const raw = oldSnap.data()?.projects as unknown[]
            if (Array.isArray(raw) && raw.length > 0) {
              const projects = raw.map((p) =>
                migrateOldProject(p as Record<string, unknown>)
              )
              for (const p of projects as ProjectData[]) {
                await createProject(p)
              }
              saveToLocalStorage(projects)
              return { projects, source: 'firebase' }
            }
          }
        }
      }

      const migrated = localStorage.getItem(MIGRATION_FLAG)
      if (!migrated) {
        const local = loadFromLocalStorage()
        if (local.length > 0) {
          for (const p of local) {
            const project = migrateOldProject(p as Record<string, unknown>) as ProjectData
            await createProject(project)
          }
          localStorage.setItem(MIGRATION_FLAG, '1')
          return { projects: local, source: 'firebase' }
        }
      }

      return { projects: [], source: 'firebase' }
    } catch (e) {
      console.warn('Firestore load failed, falling back to localStorage:', e)
    }
  }

  const raw = loadFromLocalStorage()
  const projects = Array.isArray(raw)
    ? raw.map((p) => migrateOldProject(p as Record<string, unknown>))
    : []
  return { projects, source: 'local' }
}

export async function createProject(project: ProjectData): Promise<void> {
  saveToLocalStorage([
    ...(loadFromLocalStorage() as ProjectData[]).filter((p) => p.id !== project.id),
    project,
  ])

  if (isFirebaseConfigured()) {
    try {
      const projectsRef = await getProjectsRef()
      const ref = doc(projectsRef, project.id)
      await setDoc(ref, {
        name: project.name,
        notebooks: project.notebooks,
        createdAt: project.createdAt,
      })
    } catch (e) {
      console.warn('Firestore create failed:', e)
    }
  }
}

export async function updateProject(project: ProjectData): Promise<void> {
  const local = loadFromLocalStorage() as ProjectData[]
  const updated = local.map((p) => (p.id === project.id ? project : p))
  saveToLocalStorage(updated)

  if (isFirebaseConfigured()) {
    try {
      const projectsRef = await getProjectsRef()
      const ref = doc(projectsRef, project.id)
      await updateDoc(ref, {
        name: project.name,
        notebooks: project.notebooks,
      })
    } catch (e) {
      console.warn('Firestore update failed:', e)
    }
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  const local = (loadFromLocalStorage() as ProjectData[]).filter((p) => p.id !== projectId)
  saveToLocalStorage(local)

  if (isFirebaseConfigured()) {
    try {
      const projectsRef = await getProjectsRef()
      const ref = doc(projectsRef, projectId)
      await deleteDoc(ref)
    } catch (e) {
      console.warn('Firestore delete failed:', e)
    }
  }
}

export async function saveProjects(
  projects: unknown[],
  _source: 'firebase' | 'local'
): Promise<void> {
  saveToLocalStorage(projects)
  if (!isFirebaseConfigured()) return

  try {
    const projectsRef = await getProjectsRef()
    for (const p of projects as ProjectData[]) {
      const ref = doc(projectsRef, p.id)
      await setDoc(ref, {
        name: p.name,
        notebooks: p.notebooks,
        createdAt: p.createdAt,
      })
    }
    const existingIds = new Set((projects as ProjectData[]).map((x) => x.id))
    const snap = await getDocs(projectsRef)
    for (const d of snap.docs) {
      if (!existingIds.has(d.id)) await deleteDoc(doc(projectsRef, d.id))
    }
  } catch (e) {
    console.warn('Firestore sync failed:', e)
  }
}
