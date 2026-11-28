import type { AuthorizationAgent } from '@janeirodigital/interop-authorization-agent'
import { ActivityRegistry } from '@janeirodigital/interop-authorization-agent'
import type { EmbeddedNeedBasedAccessRequest } from '@janeirodigital/interop-data-model'
import type { ActivityCompleted, ActivityData } from '@janeirodigital/interop-data-model'
import { isActivityClass } from '@janeirodigital/interop-data-model'
import { INTEROP } from '@janeirodigital/interop-utils'
import {
  AdminAuthorizationGranted,
  AdminAuthorizationRevoked,
  AgentRegistrationAdded,
  AuthorizationGranted,
  AuthorizationRevoked,
  DelegatedGrantsUpdated,
  InvitationAccepted,
  InvitationCreated,
  NeedBasedAccessRequestReceived,
  NeedBasedAccessRequestSent,
  RoleCreated,
  RoleDeleted,
  RoleMembershipChanged,
} from '@janeirodigital/sai-api-messages'
import {
  BadRequestHttpError,
  HttpError,
  OperationHttpHandler,
  ResponseDescription,
  readableToString,
} from '@solid/community-server'
import type { OperationHttpHandlerInput } from '@solid/community-server'
import { WorkflowExecutionAlreadyStartedError } from '@temporalio/client'
import { decodeUnknownSync } from 'effect/Schema'
import { getLoggerFor } from 'global-logger-factory'

import type { ActivityEvents } from './ActivityEvents.js'
import type { ActivityWebhookStore } from './ActivityWebhookStore.js'
import type { SessionManager } from './SessionManager'
import type { DelegatedGrantsConsumerInput } from './temporal/activities/grants.js'
import { Temporal } from './temporal/client.js'
import {
  processNeedBasedAccessRequest,
  processNeedBasedAccessRequestReceived,
} from './temporal/workflows/access-request.js'
import {
  processAdminAuthorizationGranted,
  processAdminAuthorizationRevoked,
} from './temporal/workflows/admin.js'
import {
  createRole,
  delegatedGrantsUpdatedSignal,
  processAuthorizationGranted,
  processAuthorizationRevoked,
  processDelegatedGrantsUpdated,
  processRoleDeletion,
  processRoleMembershipChange,
} from './temporal/workflows/grants.js'
import { createInvitation } from './temporal/workflows/invitation.js'
import { acceptInvitation, establishReciprocal } from './temporal/workflows/reciprocal.js'

type ActivityChannel = NonNullable<Awaited<ReturnType<ActivityWebhookStore['findBySendTo']>>>

const socialAgentRef = (id: string): { id: string; type: Array<string> } => ({
  id,
  type: [INTEROP.SocialAgent],
})

export class ActivityWebhookHandler extends OperationHttpHandler {
  protected readonly logger = getLoggerFor(this)
  public constructor(
    private readonly activityWebhookStore: ActivityWebhookStore,
    private readonly sessionManager: SessionManager,
    private readonly activityEvents: ActivityEvents
  ) {
    super()
  }
  public async handle({ operation }: OperationHttpHandlerInput): Promise<ResponseDescription> {
    const channel = await this.activityWebhookStore.findBySendTo(operation.target.path)
    if (!channel) {
      throw new HttpError(410, 'GoneHttpError', `Unknown webhook channel: ${operation.target.path}`)
    }

    let requestBody: { type: string; object?: string }
    try {
      requestBody = JSON.parse(await readableToString(operation.body.data))
    } catch (error) {
      throw new BadRequestHttpError(error.message)
    }

    if (requestBody.type === 'Add' && requestBody.object) {
      const session = await this.sessionManager.getSession(channel.webId)
      let activity: Awaited<ReturnType<typeof ActivityRegistry.loadActivity>>
      try {
        activity = await ActivityRegistry.loadActivity(requestBody.object, session.fetch)
      } catch (error: unknown) {
        const status = (error as { response?: { status?: number } }).response?.status
        if (
          status === 404 ||
          (error instanceof Error && /failed to fetch .*: 404$/u.test(error.message))
        ) {
          throw new HttpError(410, 'GoneHttpError', `Unknown activity: ${requestBody.object}`)
        }
        throw error
      }

      await this.forwardActivity(activity, session, channel.webId)

      const isRegistryOwner = session.registrySet.hasActivityRegistry?.id === channel.topic
      if (!isRegistryOwner) {
        return new ResponseDescription(200)
      }

      const temporal = new Temporal()
      await temporal.init()
      await this.dispatch(activity, channel, session, temporal)
    }
    return new ResponseDescription(200)
  }

  private async dispatch(
    activity: ActivityData,
    channel: ActivityChannel,
    session: AuthorizationAgent,
    temporal: Temporal
  ): Promise<void> {
    const client = temporal.client

    if (isActivityClass(activity, 'AuthorizationDenied')) {
      return
    }

    if (isActivityClass(activity, 'InvitationAccepted')) {
      const decoded = decodeUnknownSync(InvitationAccepted)(activity)
      await client.workflow.start(acceptInvitation, {
        taskQueue: 'reciprocal-registration',
        args: [
          channel.webId,
          { ...decoded.object, type: [...decoded.object.type] },
          channel.accountId,
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (isActivityClass(activity, 'InvitationCreated')) {
      const decoded = decodeUnknownSync(InvitationCreated)(activity)
      await client.workflow.start(createInvitation, {
        taskQueue: 'create-grants',
        args: [
          channel.webId,
          { ...decoded.object, type: [...decoded.object.type] },
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (isActivityClass(activity, 'NeedBasedAccessRequestReceived')) {
      const decoded = decodeUnknownSync(NeedBasedAccessRequestReceived)(activity)
      await client.workflow.start(processNeedBasedAccessRequestReceived, {
        taskQueue: 'create-grants',
        args: [
          socialAgentRef(channel.webId),
          { ...decoded.object, type: [...decoded.object.type] } as EmbeddedNeedBasedAccessRequest,
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (isActivityClass(activity, 'NeedBasedAccessRequestSent')) {
      const decoded = decodeUnknownSync(NeedBasedAccessRequestSent)(activity)
      await client.workflow.start(processNeedBasedAccessRequest, {
        taskQueue: 'create-grants',
        args: [
          socialAgentRef(channel.webId),
          { ...decoded.object, type: [...decoded.object.type] } as EmbeddedNeedBasedAccessRequest,
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (isActivityClass(activity, 'AgentRegistrationAdded')) {
      const decoded = decodeUnknownSync(AgentRegistrationAdded)(activity)
      await client.workflow.start(establishReciprocal, {
        taskQueue: 'reciprocal-registration',
        args: [
          channel.webId,
          { ...decoded.object, type: [...decoded.object.type] },
          channel.accountId,
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (isActivityClass(activity, 'AuthorizationGranted')) {
      const decoded = decodeUnknownSync(AuthorizationGranted)(activity)
      await client.workflow.start(processAuthorizationGranted, {
        taskQueue: 'create-grants',
        args: [
          socialAgentRef(channel.webId),
          decoded.object as never,
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (isActivityClass(activity, 'AuthorizationRevoked')) {
      const decoded = decodeUnknownSync(AuthorizationRevoked)(activity)
      await client.workflow.start(processAuthorizationRevoked, {
        taskQueue: 'create-grants',
        args: [
          socialAgentRef(channel.webId),
          decoded.object.map((ref) => ({ id: ref.id, type: [...ref.type] })),
          decoded.grantee,
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (
      isActivityClass(activity, 'AdminAuthorizationGranted') ||
      isActivityClass(activity, 'AdminAuthorizationRevoked')
    ) {
      if (isActivityClass(activity, 'AdminAuthorizationGranted')) {
        const decoded = decodeUnknownSync(AdminAuthorizationGranted)(activity)
        await client.workflow.start(processAdminAuthorizationGranted, {
          taskQueue: 'create-grants',
          args: [
            socialAgentRef(channel.webId),
            { ...decoded.object, type: [...decoded.object.type] },
            { id: activity.id, type: [...decoded.type] },
          ],
          workflowId: crypto.randomUUID(),
        })
      } else {
        const decoded = decodeUnknownSync(AdminAuthorizationRevoked)(activity)
        await client.workflow.start(processAdminAuthorizationRevoked, {
          taskQueue: 'create-grants',
          args: [
            socialAgentRef(channel.webId),
            { ...decoded.object, type: [...decoded.object.type] },
            { id: activity.id, type: [...decoded.type] },
          ],
          workflowId: crypto.randomUUID(),
        })
      }
      return
    }

    if (isActivityClass(activity, 'RoleCreated')) {
      const decoded = decodeUnknownSync(RoleCreated)(activity)
      await client.workflow.start(createRole, {
        taskQueue: 'create-grants',
        args: [
          socialAgentRef(channel.webId),
          {
            ...decoded.object,
            type: [...decoded.object.type],
            members: [...decoded.object.members],
          },
          { id: activity.id, type: [...decoded.type] },
        ],
        workflowId: crypto.randomUUID(),
      })
      return
    }

    if (
      isActivityClass(activity, 'RoleMembershipChanged') ||
      isActivityClass(activity, 'RoleDeleted')
    ) {
      if (isActivityClass(activity, 'RoleMembershipChanged')) {
        const decoded = decodeUnknownSync(RoleMembershipChanged)(activity)
        await client.workflow.start(processRoleMembershipChange, {
          taskQueue: 'create-grants',
          args: [
            socialAgentRef(channel.webId),
            {
              ...decoded.object,
              type: [...decoded.object.type],
              members: [...decoded.object.members],
            },
            { id: activity.id, type: [...decoded.type] },
          ],
          workflowId: crypto.randomUUID(),
        })
      } else {
        const decoded = decodeUnknownSync(RoleDeleted)(activity)
        await client.workflow.start(processRoleDeletion, {
          taskQueue: 'create-grants',
          args: [
            socialAgentRef(channel.webId),
            {
              ...decoded.object,
              type: [...decoded.object.type],
              members: [...decoded.object.members],
            },
            { id: activity.id, type: [...decoded.type] },
          ],
          workflowId: crypto.randomUUID(),
        })
      }
      return
    }

    if (isActivityClass(activity, 'DelegatedGrantsUpdated')) {
      const decoded = decodeUnknownSync(DelegatedGrantsUpdated)(activity)
      const workflowId = `delegated-grants:${channel.webId}:${decoded.target}`
      const args: [DelegatedGrantsConsumerInput] = [
        { webId: socialAgentRef(channel.webId), peerId: socialAgentRef(decoded.target) },
      ]
      await this.startOrSignal(
        workflowId,
        () =>
          client.workflow.start(processDelegatedGrantsUpdated, {
            taskQueue: 'create-grants',
            args,
            workflowId,
          }),
        () => client.workflow.getHandle(workflowId).signal(delegatedGrantsUpdatedSignal)
      )
      return
    }
  }

  private async startOrSignal(
    workflowId: string,
    start: () => Promise<unknown>,
    signal: () => Promise<unknown>
  ): Promise<void> {
    try {
      await start()
      return
    } catch (error) {
      if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
        throw error
      }
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await signal()
        return
      } catch {
        try {
          await start()
          return
        } catch (error) {
          if (!(error instanceof WorkflowExecutionAlreadyStartedError)) {
            throw error
          }
        }
      }
    }
    this.logger.warn(`could not start or signal ${workflowId}; leaving it to the sweep`)
  }

  private async forwardActivity(
    activity: ActivityData,
    session: AuthorizationAgent,
    webId: string
  ): Promise<void> {
    if (isActivityClass(activity, 'ActivityCompleted')) {
      try {
        const completed = await ActivityRegistry.loadActivity(
          (activity as ActivityCompleted).target,
          session.fetch
        )
        this.activityEvents.onActivityAdded(webId, { ...completed, status: 'done' })
      } catch (error) {
        this.logger.error(
          `Failed to load completed activity ${(activity as ActivityCompleted).target}: ${
            (error as Error).message
          }`
        )
      }
    } else {
      this.activityEvents.onActivityAdded(webId, { ...activity, status: 'pending' })
    }
  }
}
