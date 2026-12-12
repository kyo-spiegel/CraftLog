import { projectSchema } from '../src/core/model'

export const exampleProjects = [
  projectSchema.parse({ id: 'craft-alpha', number: 'CL-101', name: '青いしおり', category: 'craft',
    status: '制作中', state: 'active', estimate: { min: 7200, max: 10800 },
    stages: [{ id: 'draw', name: '下描き', estimate: null }, { id: 'sew', name: '刺繍', estimate: { min: 3600, max: 5400 } }] }),
  projectSchema.parse({ id: 'craft-beta', number: 'CL-102', name: '風のブローチ', category: 'craft',
    status: '制作中', state: 'active', estimate: null, stages: [{ id: 'draw', name: '下描き', estimate: null }] }),
  projectSchema.parse({ id: 'digital-alpha', number: 'CL-201', name: '月の壁紙', category: 'digital',
    status: '制作中', state: 'active', estimate: null, stages: [{ id: 'draw', name: 'ラフ', estimate: null }] }),
]
