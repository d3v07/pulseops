import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { eventValidationSchema, type Event } from './schemas/event';

export interface AuthenticatedTenant {
    orgId: string;
    projectId?: string;
}

export interface IngestedEvent {
    id: string;
    org_id: string;
    project_id: string;
    event_name: string;
    user_id?: string;
    session_id: string;
    properties: Record<string, unknown>;
    timestamp: string;
}

export class ProjectMismatchError extends Error {
    constructor() {
        super('Project does not match authenticated API key');
        this.name = 'ProjectMismatchError';
    }
}

export class MissingProjectError extends Error {
    constructor() {
        super('Missing project_id');
        this.name = 'MissingProjectError';
    }
}

export function parseEventPayload(payload: Event): z.infer<typeof eventValidationSchema> {
    return eventValidationSchema.parse(payload);
}

export function bindEventToTenant(
    payload: Event,
    tenant: AuthenticatedTenant,
    eventId: string = randomUUID()
): IngestedEvent {
    const validatedEvent = parseEventPayload(payload);
    const projectId = tenant.projectId || validatedEvent.project_id;

    if (!projectId) {
        throw new MissingProjectError();
    }

    if (tenant.projectId && validatedEvent.project_id && tenant.projectId !== validatedEvent.project_id) {
        throw new ProjectMismatchError();
    }

    return {
        id: eventId,
        org_id: tenant.orgId,
        project_id: projectId,
        event_name: validatedEvent.event_name,
        user_id: validatedEvent.user_id,
        session_id: validatedEvent.session_id || randomUUID(),
        properties: validatedEvent.properties || {},
        timestamp: validatedEvent.timestamp || new Date().toISOString(),
    };
}

export function kafkaKeyForEvent(event: Pick<IngestedEvent, 'org_id' | 'project_id' | 'user_id' | 'session_id' | 'id'>) {
    return [
        event.org_id,
        event.project_id,
        event.user_id || event.session_id || event.id,
    ].join(':');
}
