import { describe, it, expect } from '@jest/globals';
import {
    bindEventToTenant,
    kafkaKeyForEvent,
    MissingProjectError,
    ProjectMismatchError,
} from '../../src/events';

describe('ingest event binding', () => {
    const orgId = '00000000-0000-0000-0000-000000000001';
    const projectId = '00000000-0000-0000-0000-000000000002';
    const otherProjectId = '00000000-0000-0000-0000-000000000003';

    it('binds events to the authenticated org and project', () => {
        const event = bindEventToTenant(
            {
                event_name: 'signup',
                project_id: projectId,
                user_id: 'user_1',
            },
            { orgId, projectId },
            'event_1'
        );

        expect(event.id).toBe('event_1');
        expect(event.org_id).toBe(orgId);
        expect(event.project_id).toBe(projectId);
    });

    it('rejects payload project mismatch for project-scoped keys', () => {
        expect(() => bindEventToTenant(
            {
                event_name: 'signup',
                project_id: otherProjectId,
            },
            { orgId, projectId },
            'event_1'
        )).toThrow(ProjectMismatchError);
    });

    it('requires a project when the API key is not project scoped', () => {
        expect(() => bindEventToTenant(
            { event_name: 'signup' },
            { orgId },
            'event_1'
        )).toThrow(MissingProjectError);
    });

    it('partitions Kafka keys by tenant plus user/session/event identity', () => {
        const event = bindEventToTenant(
            {
                event_name: 'signup',
                project_id: projectId,
                user_id: 'user_1',
            },
            { orgId, projectId },
            'event_1'
        );

        expect(kafkaKeyForEvent(event)).toBe(`${orgId}:${projectId}:user_1`);
    });
});
