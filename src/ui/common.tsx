import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowUpRight, CircleAlert, Clock3, Layers3, X } from 'lucide-react'
import { categoryLabel, googleLink, type Category, type Project } from '../core/model'
import { formatTime } from '../core/time'

export const titles = { home: 'ホーム', projects: '案件', history: '作業履歴', analysis: '分析', rest: '睡眠', settings: '設定' }
export type Page = keyof typeof titles
export const hrefFor = (page: Page) => '#/' + (page === 'home' ? '' : page)
export const pages = Object.keys(titles) as Page[]
export function pageFromHash(): Page {
  const part = location.hash.slice(2)
  return pages.find(page => page === part) ?? 'home'
}
export function Brand() {
  return <div className="brand"><span className="brand-icon"><Layers3 size={23} strokeWidth={2.4}/></span><span>CraftLog</span></div>
}
export function CategoryMark({ value }: { value: Category }) {
  return <span className={'category-mark ' + value}><i />{categoryLabel[value]}</span>
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><Clock3 size={21}/><strong>{title}</strong>{children}</div>
}
export function Notice({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <div className={'notice' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}><CircleAlert size={17}/><div>{children}</div></div>
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} onCancel={onClose} aria-label={title}>
    <div className="dialog-head"><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="閉じる"><X size={20}/></button></div>
    {children}
  </dialog>
}
export const estimateText = (estimate: Project['estimate']) => !estimate ? '未設定' :
  estimate.min === estimate.max ? formatTime(estimate.min) : formatTime(estimate.min) + ' 〜 ' + formatTime(estimate.max)
export function GoogleLink({ url, children }: { url: string | undefined; children: ReactNode }) {
  const safe = googleLink(url, ['docs.google.com', 'drive.google.com'])
  return safe ? <a className="text-link" href={safe} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={15}/></a> : null
}
