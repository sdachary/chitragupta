import { CheckCircle } from 'lucide-react'

export default function PlanFeature({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <CheckCircle className="h-4 w-4 text-primary" />
      {children}
    </li>
  )
}