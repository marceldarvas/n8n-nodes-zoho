// ABOUTME: Bigin Tag resource: batching, per-record results, name guards and API version rules.
// ABOUTME: Fakes requestOAuth2 and checks the requests sent and the results returned.
import type { IExecuteFunctions } from 'n8n-workflow';
import {
	BIGIN_TAG_READ_BATCH,
	BIGIN_TAG_WRITE_BATCH,
	buildTagInputs,
	chunk,
	handleTagOperations,
	parseList,
	toDeleteTagResult,
	toRecordResults,
	toRecordTags,
} from '../BiginTagOperations';

describe('Bigin tag helpers', () => {
	it('parseList trims, splits on commas/newlines and de-duplicates', () => {
		expect(parseList(' a, b ,,a\nc ')).toEqual(['a', 'b', 'c']);
		expect(parseList(undefined)).toEqual([]);
		expect(parseList(['x', ' y ', 'x'])).toEqual(['x', 'y']);
	});

	it('chunk splits into batches of the given size', () => {
		const ids = Array.from({ length: 1201 }, (_, i) => String(i));
		const batches = chunk(ids, BIGIN_TAG_WRITE_BATCH);
		expect(batches.map((b) => b.length)).toEqual([500, 500, 201]);
	});

	it('buildTagInputs pairs names with optional ids by position', () => {
		expect(buildTagInputs(['A', 'B'], ['1'])).toEqual([{ name: 'A', id: '1' }, { name: 'B' }]);
	});

	it('toRecordResults returns one result per record with Bigin code/message', () => {
		const results = toRecordResults(
			{
				statusCode: 200,
				body: {
					data: [
						{ code: 'SUCCESS', status: 'success', message: 'tags updated successfully', details: { id: '1' } },
						{ code: 'INVALID_DATA', status: 'error', message: 'invalid data', details: { id: '2' } },
					],
				},
			},
			['1', '2'],
		);
		expect(results.map((r) => [r.id, r.code, r.status])).toEqual([
			['1', 'SUCCESS', 'success'],
			['2', 'INVALID_DATA', 'error'],
		]);
		expect(results[1].httpStatus).toBe(200);
	});

	it('toRecordResults reports a call-level error once per sent id', () => {
		const results = toRecordResults(
			{ statusCode: 400, body: { code: 'INVALID_DATA', message: 'body', status: 'error', details: {} } },
			['9', '8'],
		);
		expect(results).toHaveLength(2);
		expect(results.every((r) => r.code === 'INVALID_DATA' && r.status === 'error')).toBe(true);
	});

	it('toRecordTags distinguishes found, not found (empty body) and error', () => {
		const found = toRecordTags({ statusCode: 200, body: { data: [{ id: '1', Tag: [{ name: 'T', id: 't' }] }] } }, ['1', '2']);
		expect(found[0]).toEqual({ id: '1', found: true, tags: [{ name: 'T', id: 't' }] });
		expect(found[1]).toEqual({ id: '2', found: false, tags: [] });

		const gone = toRecordTags({ statusCode: 204, body: undefined }, ['3']);
		expect(gone[0]).toEqual({ id: '3', found: false, tags: [] });
		expect(gone[0].error).toBeUndefined();

		const failed = toRecordTags({ statusCode: 400, body: { code: 'INVALID_REQUEST', status: 'error' } }, ['x']);
		expect(failed[0].found).toBe(false);
		expect(failed[0].error).toMatchObject({ httpStatus: 400, code: 'INVALID_REQUEST' });
	});

	it('toDeleteTagResult reads the v2 { tags: [row] } shape', () => {
		const result = toDeleteTagResult(
			{ statusCode: 200, body: { tags: [{ code: 'SUCCESS', status: 'success', message: 'tags deleted successfully', details: { id: '9' } }] } },
			'9',
		);
		expect(result).toMatchObject({ id: '9', code: 'SUCCESS', status: 'success', message: 'tags deleted successfully', httpStatus: 200 });
	});

	it('toDeleteTagResult reports a call-level error against the sent id', () => {
		const result = toDeleteTagResult(
			{ statusCode: 400, body: { code: 'INVALID_DATA', status: 'error', message: 'tags not found' } },
			'missing',
		);
		expect(result).toMatchObject({ id: 'missing', code: 'INVALID_DATA', status: 'error', message: 'tags not found', httpStatus: 400 });
	});
});

describe('handleTagOperations', () => {
	function makeContext(params: Record<string, unknown>, requests: any[], responder: (opts: any) => any) {
		return {
			getCredentials: async () => ({ accessTokenUrl: 'https://accounts.zoho.eu/oauth/v2/token' }),
			getNode: () => ({ name: 'Zoho Bigin', type: 'x', typeVersion: 1, position: [0, 0], parameters: {}, id: '1' }),
			getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback),
			helpers: {
				requestOAuth2: async (_cred: string, options: any) => {
					requests.push(options);
					return responder(options);
				},
			},
		} as unknown as IExecuteFunctions;
	}

	const ok = (body: unknown) => ({ statusCode: 200, headers: {}, body });

	it('addTags splits 1201 ids into three calls of max 500, one attempt each, on the EU v2 host', async () => {
		const ids = Array.from({ length: 1201 }, (_, i) => String(1000 + i));
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: ids.join(','), tagNames: 'T1', tagIds: '', overWrite: false, createMissingTags: true, tagOptions: {} },
			requests,
			(opts) => ok({ data: opts.body.ids.map((id: string) => ({ code: 'SUCCESS', status: 'success', message: 'ok', details: { id } })) }),
		);
		const out = (await handleTagOperations(ctx, 'addTags', 0)) as any[];
		expect(requests.map((r) => r.body.ids.length)).toEqual([500, 500, 201]);
		expect(requests[0].url).toBe('https://www.zohoapis.eu/bigin/v2/Contacts/actions/add_tags');
		expect(requests[0].qs).toEqual({ over_write: false });
		expect(out).toHaveLength(1201);
	});

	it('addTags refuses unknown tag names before writing unless Create Missing Tags is on', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: '1', tagNames: 'Typo', createMissingTags: false, tagOptions: {} },
			requests,
			() => ok({ tags: [{ name: 'Real', id: '1' }] }),
		);
		await expect(handleTagOperations(ctx, 'addTags', 0)).rejects.toThrow(/Typo.*Nothing was written/);
		expect(requests).toHaveLength(1);
		expect(requests[0].method).toBe('GET');
	});

	it('addTags guard matches tag names case-insensitively like Bigin', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: '1', tagNames: 'win', createMissingTags: false, tagOptions: {} },
			requests,
			(opts) =>
				opts.method === 'GET'
					? ok({ tags: [{ name: 'WIN', id: '1' }] })
					: ok({ data: [{ code: 'SUCCESS', status: 'success', message: 'ok', details: { id: '1' } }] }),
		);
		const out = (await handleTagOperations(ctx, 'addTags', 0)) as any[];
		expect(out[0].code).toBe('SUCCESS');
	});

	it('addTags refuses tag IDs that do not line up one-to-one with the tag names, before any request', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: '1', tagNames: 'A', tagSelect: ['B'], tagIds: '11', createMissingTags: true, tagOptions: {} },
			requests,
			() => ok({ data: [] }),
		);
		await expect(handleTagOperations(ctx, 'addTags', 0)).rejects.toThrow(/1 tag ID.*2 tag names.*A, B/);
		expect(requests).toHaveLength(0);
	});

	it('addTags pairs tag IDs with the tag names when the counts match', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: '1', tagNames: 'A', tagSelect: ['B'], tagIds: '11,22', createMissingTags: true, tagOptions: {} },
			requests,
			() => ok({ data: [] }),
		);
		await handleTagOperations(ctx, 'addTags', 0);
		expect(requests[0].body.tags).toEqual([{ name: 'A', id: '11' }, { name: 'B', id: '22' }]);
	});

	it('addTags/removeTags on v1 are rejected with a clear error (v2 only)', async () => {
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: '1', tagNames: 'T', tagOptions: { apiVersion: 'v1' } },
			[],
			() => ok({}),
		);
		await expect(handleTagOperations(ctx, 'removeTags', 0)).rejects.toThrow(/only supported on API v2/);
	});

	it('addTags returns per-record results from HTTP 4xx bodies without throwing and does not retry', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', recordIds: '1', tagNames: 'T', createMissingTags: true, tagOptions: {} },
			requests,
			() => {
				throw Object.assign(new Error('Bad request'), {
					statusCode: 400,
					response: { body: { data: [{ code: 'INVALID_DATA', status: 'error', message: 'invalid data', details: { id: '1' } }] } },
				});
			},
		);
		const out = (await handleTagOperations(ctx, 'addTags', 0)) as any[];
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ id: '1', code: 'INVALID_DATA', httpStatus: 400 });
		expect(requests).toHaveLength(1);
	});

	it('removeTags sends ids and tag names in the JSON body on v2', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Pipelines', recordIds: '5,6', tagNames: 'A,B', tagOptions: {} },
			requests,
			() => ok({ data: [] }),
		);
		await handleTagOperations(ctx, 'removeTags', 0);
		expect(requests[0].url).toBe('https://www.zohoapis.eu/bigin/v2/Pipelines/actions/remove_tags');
		expect(requests[0].body).toEqual({ ids: ['5', '6'], tags: [{ name: 'A' }, { name: 'B' }] });
	});

	it('getRecordTags reads 100 ids per call', async () => {
		const ids = Array.from({ length: BIGIN_TAG_READ_BATCH + 1 }, (_, i) => String(i + 1));
		const requests: any[] = [];
		const ctx = makeContext({ tagModule: 'Contacts', recordIds: ids.join(','), tagOptions: {} }, requests, () => ok({ data: [] }));
		const out = (await handleTagOperations(ctx, 'getRecordTags', 0)) as any[];
		expect(requests.map((r) => r.qs.ids.split(',').length)).toEqual([100, 1]);
		expect(out).toHaveLength(101);
	});

	it('maps the Pipeline module to Deals on v1 reads', async () => {
		const requests: any[] = [];
		const ctx = makeContext({ tagModule: 'Pipelines', recordIds: '7', tagOptions: { apiVersion: 'v1' } }, requests, () => ({ statusCode: 204, headers: {}, body: '' }));
		const out = (await handleTagOperations(ctx, 'getRecordTags', 0)) as any[];
		expect(requests[0].url).toBe('https://www.zohoapis.eu/bigin/v1/Deals/7');
		expect(out[0]).toEqual({ id: '7', found: false, tags: [] });
	});

	it('deleteTags DELETEs /settings/tags/{id} on the EU v2 host with no module query, one attempt, no retry', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', tagIds: '111,222', tagNames: '', tagOptions: {} },
			requests,
			() => {
				if (requests.length > 2) throw new Error('unexpected retry');
				const id = requests[requests.length - 1].url.split('/').pop();
				return ok({ tags: [{ code: 'SUCCESS', status: 'success', message: 'tags deleted successfully', details: { id } }] });
			},
		);
		const out = (await handleTagOperations(ctx, 'deleteTags', 0)) as any[];
		expect(requests.map((r) => r.method + ' ' + r.url)).toEqual([
			'DELETE https://www.zohoapis.eu/bigin/v2/settings/tags/111',
			'DELETE https://www.zohoapis.eu/bigin/v2/settings/tags/222',
		]);
		expect(requests.every((r) => !r.qs || Object.keys(r.qs).length === 0)).toBe(true);
		expect(out).toHaveLength(2);
		expect(out[0]).toMatchObject({ id: '111', code: 'SUCCESS', httpStatus: 200 });
	});

	it('deleteTags resolves names via the module list (case-insensitive) and does not DELETE unknown names', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', tagIds: '', tagNames: 'win, Missing', tagOptions: {} },
			requests,
			(opts) =>
				opts.method === 'GET'
					? ok({ tags: [{ name: 'WIN', id: '891014' }] })
					: ok({ tags: [{ code: 'SUCCESS', status: 'success', message: 'tags deleted successfully', details: { id: '891014' } }] }),
		);
		const out = (await handleTagOperations(ctx, 'deleteTags', 0)) as any[];
		expect(requests[0]).toMatchObject({ method: 'GET', url: 'https://www.zohoapis.eu/bigin/v2/settings/tags', qs: { module: 'Contacts' } });
		expect(requests.filter((r) => r.method === 'DELETE').map((r) => r.url)).toEqual([
			'https://www.zohoapis.eu/bigin/v2/settings/tags/891014',
		]);
		expect(out).toEqual([
			expect.objectContaining({ id: null, code: 'INVALID_DATA', status: 'error', message: 'tags not found: Missing', httpStatus: 0 }),
			expect.objectContaining({ id: '891014', code: 'SUCCESS', httpStatus: 200 }),
		]);
	});

	it('deleteTags returns a per-id INVALID_DATA result from HTTP 400 and does not retry', async () => {
		const requests: any[] = [];
		const ctx = makeContext(
			{ tagModule: 'Contacts', tagIds: '000', tagNames: '', tagOptions: {} },
			requests,
			() => {
				throw Object.assign(new Error('Bad request'), {
					statusCode: 400,
					response: { body: { code: 'INVALID_DATA', status: 'error', message: 'tags not found' } },
				});
			},
		);
		const out = (await handleTagOperations(ctx, 'deleteTags', 0)) as any[];
		expect(out).toHaveLength(1);
		expect(out[0]).toMatchObject({ id: '000', code: 'INVALID_DATA', message: 'tags not found', httpStatus: 400 });
		expect(requests).toHaveLength(1);
	});

	it('deleteTags on v1 is rejected with a clear error (v2 only)', async () => {
		const ctx = makeContext(
			{ tagModule: 'Contacts', tagIds: '1', tagOptions: { apiVersion: 'v1' } },
			[],
			() => ok({}),
		);
		await expect(handleTagOperations(ctx, 'deleteTags', 0)).rejects.toThrow(/only supported on API v2/);
	});
});
