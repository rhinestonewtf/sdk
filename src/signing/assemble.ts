import type { Hex } from 'viem'
import type { SigningContext } from './context'
import { encodePlannedValidatorContribution } from './contribution'
import { runSigningStep } from './error'
import type { SigningStageAssemblyInput } from './execute'
import { wrapErc6492Signature } from './protocols/erc6492'
import { wrapErc7739TypedDataSignature } from './protocols/erc7739'

export function assembleAccountSignature(
  input: SigningStageAssemblyInput,
  context: SigningContext,
): Readonly<Record<string, Hex>> {
  const artifact = input.stagePlan.artifacts[0]
  if (!artifact) throw new Error('Signing plan has no artifact')
  const step = <Result>(
    failureStage: Parameters<typeof runSigningStep<Result>>[0]['failureStage'],
    operation: () => Result,
  ) =>
    runSigningStep({
      plan: input.plan,
      failureStage,
      stageId: input.stage.stageId,
      artifactId: artifact.id,
      usage: artifact.usage,
      operation,
    })
  let contribution = step('validator-encode', () =>
    encodePlannedValidatorContribution({
      artifact,
      stage: input.stage,
      results: input.results,
    }),
  )
  const erc7739 = artifact.erc7739
  if (erc7739.kind !== 'none') {
    contribution = step('protocol-operation', () =>
      wrapErc7739TypedDataSignature({
        typedData: erc7739.typedData,
        signature: contribution,
      }),
    )
  }
  const accountSignature =
    artifact.accountEnvelope.kind === 'none'
      ? contribution
      : step('account-envelope', () =>
          context.accountAdapter.encodeSignatureEnvelope({
            account: context.account,
            envelope: artifact.accountEnvelope,
            validatorContribution: contribution,
            purpose: artifact.usage === 'execution' ? 'intent' : 'erc1271',
          }),
        )
  const erc6492 = artifact.erc6492
  if (erc6492.kind === 'none') {
    return { [artifact.id]: accountSignature }
  }
  const deployed = input.stage.facts.find(
    (fact) => fact.kind === 'account-deployed',
  )
  return {
    [artifact.id]:
      deployed?.kind === 'account-deployed' && deployed.deployed
        ? accountSignature
        : step('protocol-operation', () =>
            wrapErc6492Signature({
              factory: erc6492.factory,
              factoryData: erc6492.factoryData,
              signature: accountSignature,
            }),
          ),
  }
}
