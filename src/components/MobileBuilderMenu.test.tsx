import { createRef } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { MobileBuilderMenu } from './MobileBuilderMenu'

afterEach(cleanup)

it('navigates nested menus and runs the shared action', async () => {
  const action = vi.fn()
  const user = userEvent.setup()
  render(<MobileBuilderMenu buttonRef={createRef<HTMLButtonElement>()} groups={[
    { label: 'File', items: [{ type: 'submenu', label: 'Example Worlds', items: [
      { type: 'item', label: 'self_hunt_rebuild', onClick: action },
    ] }] },
  ]} />)
  await user.click(screen.getByRole('button', { name: 'Open builder menu' }))
  await user.click(screen.getByRole('button', { name: 'File' }))
  await user.click(screen.getByRole('button', { name: 'Example Worlds' }))
  await user.click(screen.getByRole('button', { name: '‹ Back' }))
  await user.click(screen.getByRole('button', { name: 'Example Worlds' }))
  await user.click(screen.getByRole('button', { name: 'self_hunt_rebuild' }))
  expect(action).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
