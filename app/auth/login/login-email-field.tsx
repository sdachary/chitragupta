'use client'

import type { UseFormReturn } from 'react-hook-form'
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { LoginFormValues } from './login-schema'

export function EmailField({ form }: { form: UseFormReturn<LoginFormValues> }) {
  return (
    <FormField
      control={form.control}
      name="email"
      render={({ field }) => (
        <FormItem>
          <FormLabel className="text-foreground/90 font-medium text-xs uppercase tracking-wider">Email Address</FormLabel>
          <FormControl>
            <Input
              id="email"
              placeholder="name@business.com"
              className="h-11 rounded-md border-border bg-transparent focus-visible:ring-ring/30 focus-visible:border-primary transition-all"
              {...field}
            />
          </FormControl>
          <FormMessage className="text-[10px]" />
        </FormItem>
      )}
    />
  )
}