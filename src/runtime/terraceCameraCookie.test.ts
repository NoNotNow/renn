import { describe, expect, it } from 'vitest'
import type { AvatarFocusSnapshot } from '@/types/world'
import { formatTerraceCameraCookie, readTerraceCameraCookie } from './terraceCameraCookie'

const focus: AvatarFocusSnapshot = {
  control: 'follow', mode: 'thirdPerson', target: 'runner',
  orbitYaw: 1.2, orbitPitch: 0.4, orbitDistance: 6, targetVerticalAngle: 3,
}

describe('Terrace camera cookie', () => {
  it('restores the last orbit for the matching avatar', () => {
    const cookie = formatTerraceCameraCookie(focus).split(';')[0]!
    expect(readTerraceCameraCookie('other=1; ' + cookie, 'runner')).toEqual(focus)
    expect(readTerraceCameraCookie(cookie, 'other')).toBeNull()
  })
  it('ignores malformed cookies', () => {
    expect(readTerraceCameraCookie('rennTerraceCamera=%E0%A4', 'runner')).toBeNull()
    expect(readTerraceCameraCookie('rennTerraceCamera=%7B%7D', 'runner')).toBeNull()
  })
})
