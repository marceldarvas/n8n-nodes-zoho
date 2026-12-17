// ABOUTME: Bigin list, get and search when Bigin answers 204 or an empty body.
// ABOUTME: Fakes requestOAuth2 and checks the handlers return [] or {} after one GET.
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { ZohoBigin } from '../ZohoBigin.node';

interface Call {
	method: string;
	url: string;
	qs?: IDataObject;
}

const BASE = 'https://www.zohoapis.eu/bigin/v1';

function makeCtx(reply: unknown, params: Record<string, unknown>) {
	const calls: Call[] = [];
	const ctx = {
		getCredentials: async () => ({ accessTokenUrl: 'https://accounts.zoho.eu/oauth/v2/token' }),
		getNode: () => ({ name: 'Zoho Bigin', type: 'x', typeVersion: 1, position: [0, 0], parameters: {}, id: '1' }),
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		helpers: {
			requestOAuth2: async (_c: string, options: Call) => {
				calls.push({ method: options.method, url: options.url, qs: options.qs });
				return reply;
			},
		},
	};
	return { ctx: ctx as unknown as IExecuteFunctions, calls };
}

// requestOAuth2 yields these for HTTP 204 / an empty body.
const EMPTY_REPLIES: Array<[string, unknown]> = [
	['undefined', undefined],
	["''", ''],
	['null', null],
];

describe('empty (204) Bigin responses', () => {
	for (const [label, reply] of EMPTY_REPLIES) {
		it(`listPipelines returns [] for ${label}, with one GET and no fields param`, async () => {
			const { ctx, calls } = makeCtx(reply, { returnAll: false, limit: 50, filters: { filter: [] } });
			expect(await ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE)).toEqual([]);
			expect(calls).toHaveLength(1);
			expect(calls[0]).toEqual({ method: 'GET', url: `${BASE}/Deals`, qs: { page: 1, per_page: 50 } });
		});

		it(`listPipelines with Return All returns [] for ${label}, one GET per page and no fields param`, async () => {
			const { ctx, calls } = makeCtx(reply, { returnAll: true, filters: { filter: [] } });
			expect(await ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE)).toEqual([]);
			expect(calls).toHaveLength(1);
			expect(calls[0].qs).toEqual({ page: 1, per_page: 200 });
		});

		it(`getPipeline returns {} for ${label}, with one GET and no fields param`, async () => {
			const { ctx, calls } = makeCtx(reply, { pipelineId: '42' });
			expect(await ZohoBigin.handlePipelineOperations(ctx, 'getPipeline', 0, BASE)).toEqual({});
			expect(calls).toHaveLength(1);
			expect(calls[0].url).toBe(`${BASE}/Deals/42`);
			expect(calls[0].qs).toBeUndefined();
		});

		it(`searchPipelines returns [] for ${label}, with one GET and no fields param`, async () => {
			const { ctx, calls } = makeCtx(reply, { searchTerm: 'ZZ', filters: { filter: [] } });
			expect(await ZohoBigin.handlePipelineOperations(ctx, 'searchPipelines', 0, BASE)).toEqual([]);
			expect(calls).toHaveLength(1);
			expect(calls[0].url).toBe(`${BASE}/Deals/search`);
			expect(Object.keys(calls[0].qs ?? {})).toEqual(['criteria']);
		});

		it(`listContacts returns [] and getContact returns {} for ${label}`, async () => {
			const list = makeCtx(reply, { returnAll: false, limit: 10, filters: { filter: [] } });
			expect(await ZohoBigin.handleContactOperations(list.ctx, 'listContacts', 0, BASE)).toEqual([]);
			const get = makeCtx(reply, { contactId: '7' });
			expect(await ZohoBigin.handleContactOperations(get.ctx, 'getContact', 0, BASE)).toEqual({});
		});
	}

	it('a populated list is returned as-is from a single GET', async () => {
		const { ctx, calls } = makeCtx({ data: [{ id: '1', Deal_Name: 'A' }] }, { returnAll: false, limit: 5, filters: { filter: [] } });
		expect(await ZohoBigin.handlePipelineOperations(ctx, 'listPipelines', 0, BASE)).toEqual([{ id: '1', Deal_Name: 'A' }]);
		expect(calls).toHaveLength(1);
	});
});
