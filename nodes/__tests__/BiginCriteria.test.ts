// ABOUTME: Bigin list filters as they reach the search criteria query string.
// ABOUTME: Drives the pipeline handler with a fake requestOAuth2 and inspects the outgoing request.
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { ZohoBigin } from '../ZohoBigin.node';

interface Call {
	method: string;
	url: string;
	qs?: IDataObject;
}

const BASE = 'https://www.zohoapis.eu/bigin/v1';

function makeCtx(params: Record<string, unknown>) {
	const calls: Call[] = [];
	const ctx = {
		getCredentials: async () => ({ accessTokenUrl: 'https://accounts.zoho.eu/oauth/v2/token' }),
		getNode: () => ({ name: 'Zoho Bigin', type: 'x', typeVersion: 1, position: [0, 0], parameters: {}, id: '1' }),
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		helpers: {
			requestOAuth2: async (_c: string, options: Call) => {
				calls.push({ method: options.method, url: options.url, qs: options.qs });
				return { data: [] };
			},
		},
	};
	return { ctx: ctx as unknown as IExecuteFunctions, calls };
}

const NOT_CONTAINS = { filter: [{ field: 'Deal_Name', operator: 'not_contains', value: 'Acme' }] };

describe('Bigin list filter criteria', () => {
	it('rejects a Does Not Contain filter before any request, on a limited list', async () => {
		const { ctx, calls } = makeCtx({ returnAll: false, limit: 10, filters: NOT_CONTAINS });
		await expect(ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE)).rejects.toThrow(
			/Does Not Contain/,
		);
		expect(calls).toHaveLength(0);
	});

	it('rejects a Does Not Contain filter before any request, with Return All', async () => {
		const { ctx, calls } = makeCtx({ returnAll: true, filters: NOT_CONTAINS });
		await expect(ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE)).rejects.toThrow(
			/Does Not Contain/,
		);
		expect(calls).toHaveLength(0);
	});

	it('sends a Contains filter as an exact equals clause, because Bigin search rejects contains', async () => {
		const { ctx, calls } = makeCtx({
			returnAll: false,
			limit: 10,
			filters: { filter: [{ field: 'Deal_Name', operator: 'contains', value: 'Acme' }] },
		});
		await ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE);
		expect(calls[0].qs).toEqual({ page: 1, per_page: 10, criteria: '(Deal_Name:equals:Acme)' });
	});

	it('sends a hyphen in a text value unescaped, which is how Bigin matches it', async () => {
		// On the dev rig, (Deal_Name:equals:PR51 live test - delete me) found the deal;
		// the same value with the hyphen sent as \- returned 204 (no match).
		const { ctx, calls } = makeCtx({
			returnAll: false,
			limit: 10,
			filters: { filter: [{ field: 'Deal_Name', operator: 'equals', value: 'PR51 live test - delete me' }] },
		});
		await ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE);
		expect(calls[0].qs).toEqual({ page: 1, per_page: 10, criteria: '(Deal_Name:equals:PR51 live test - delete me)' });
	});

	it('still sends an equals filter as an equals clause', async () => {
		const { ctx, calls } = makeCtx({
			returnAll: false,
			limit: 10,
			filters: { filter: [{ field: 'Deal_Name', operator: 'equals', value: 'Acme' }] },
		});
		await ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE);
		expect(calls[0].qs).toEqual({ page: 1, per_page: 10, criteria: '(Deal_Name:equals:Acme)' });
	});
});
