import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const workflow = readFileSync(
  resolve(root, '.github/workflows/release.yaml'),
  'utf8',
)
const devWorkflow = readFileSync(
  resolve(root, '.github/workflows/dev-package.yaml'),
  'utf8',
)
const githubPackages = 'https://npm.pkg.github.com'

const mainRef = "github.ref == 'refs/heads/main'"
const releaseRef = "github.ref == 'refs/heads/release'"
const v1Ref = "github.ref == 'refs/heads/v1'"
const hasChangesets = "needs.release-mode.outputs.has-changesets == 'true'"
const noChangesets = "needs.release-mode.outputs.has-changesets != 'true'"

describe('SDK release workflow', () => {
  it('keeps the v4 development package private', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(root, 'src/package.json'), 'utf8'),
    )
    expect(manifest.private).toBe(true)
    expect(manifest.version).toMatch(/^4\.0\.0-dev\.\d+$/)
  })

  it('has one active snapshot publisher and no docs operations', () => {
    expect(workflow).toContain(
      'branches:\n      - main\n      - release\n      - v1',
    )
    expect(workflow).not.toContain('      - solana\n')
    expect(workflow).not.toContain('refs/heads/solana')
    expect(workflow).not.toContain('      - v4\n')
    expect(workflow).not.toContain('refs/heads/v4')
    expect(workflow).not.toContain('docs-repo')
    expect(workflow).not.toContain('generate:reference')
    expect(workflow).not.toContain('SDK_REFERENCE_DOCS_')
  })

  it('gates main snapshots with build and smoke tests', () => {
    expect(workflow).toContain(`if: ${mainRef} || ${noChangesets}`)
    expect(workflow).toContain(
      `if: needs.build-and-test.result == 'success' && (${mainRef} || ${releaseRef})`,
    )
    expect(workflow).toContain(
      `- name: Run smoke integration tests\n        if: ${mainRef}\n        run: bun run test:integration:smoke -- --run`,
    )
    expect(workflow).toContain(
      `- name: Version snapshot\n        if: ${mainRef}\n        run: |`,
    )
    expect(workflow).toContain(
      `- name: Build and publish snapshot\n        if: ${mainRef}\n        run: bun run build && bunx changeset publish --tag dev`,
    )
    expect(workflow).toContain(
      "bunx changeset version --snapshot dev --snapshot-prerelease-template '{tag}-{datetime}-{commit}'",
    )
    expect(workflow).toContain(
      `if [ "\${{ needs.release-mode.outputs.has-changesets }}" != "true" ]; then`,
    )
    expect(workflow).toContain(
      `"@rhinestone/sdk": patch' '---' 'Development snapshot.' > .changeset/dev-snapshot.md`,
    )
  })

  it('opens a release PR for release changesets without publishing', () => {
    expect(workflow).toContain(
      `((${releaseRef} || ${v1Ref}) && ${hasChangesets})`,
    )
    expect(workflow).toContain(
      `- name: Create Release Pull Request or Publish\n        if: ${releaseRef} || ${v1Ref}`,
    )
  })

  it('requires full release gates before publishing and preserves v1 behavior', () => {
    const integrationStep = workflow
      .split('- name: Run all integration tests\n')[1]
      .split('\n      - name:')[0]
    expect(integrationStep).toContain(`if: ${releaseRef}`)
    expect(integrationStep).toContain('run: bun run test:integration -- --run')
    expect(integrationStep).toContain('INTEGRATION_SOLANA_FUNDER_PRIVATE_KEY:')
    expect(workflow).toContain(
      `((${mainRef} || ${releaseRef}) && needs.build-and-test.result == 'success' && needs.integration-tests.result == 'success')`,
    )
    expect(workflow).toContain(
      `(${v1Ref} && ${noChangesets} && needs.build-and-test.result == 'success')`,
    )
    expect(workflow).toContain(
      `- name: Use OIDC-capable npm\n        if: ${mainRef} || ${noChangesets}`,
    )
    expect(workflow).toContain('id-token: write')
  })
})

describe('SDK v4 dev package workflow', () => {
  it('publishes only from v4', () => {
    expect(devWorkflow).toContain(
      'on:\n  push:\n    branches:\n      - v4\n  workflow_dispatch:\n',
    )
    expect(devWorkflow).toContain("if: github.ref == 'refs/heads/v4'")
  })

  it('queues every push instead of dropping pending builds', () => {
    expect(devWorkflow).toContain(
      `concurrency:\n  group: \${{ github.workflow }}-\${{ github.ref }}\n  queue: max\n`,
    )
    expect(devWorkflow).not.toContain('cancel-in-progress')
  })

  it('publishes a private GitHub Packages build and never npm', () => {
    expect(devWorkflow).toContain(
      'permissions:\n      contents: read\n      packages: write\n',
    )
    expect(devWorkflow).not.toContain('id-token')
    expect(devWorkflow).not.toContain('registry.npmjs.org')
    expect(devWorkflow).not.toContain('changeset publish')
    expect(devWorkflow).toContain(
      `npm pkg set name=@rhinestonewtf/sdk "version=\${version}" publishConfig.registry=${githubPackages}`,
    )
    expect(devWorkflow).toContain(
      `run: npm publish --registry ${githubPackages} --tag dev`,
    )
  })

  it('tests before stamping and publishing', () => {
    const order = [
      'run: bun run test',
      'npm pkg delete private',
      'run: bun run build',
      'npm publish',
    ].map((step) => devWorkflow.indexOf(step))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
  })
})
