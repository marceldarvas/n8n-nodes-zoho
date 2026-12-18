// ABOUTME: Creating a Bigin deal (the Pipeline resource) through the node's pipeline handler.
// ABOUTME: Fakes requestOAuth2 to check the request sent and how Bigin's errors reach the user.
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { ZohoBigin } from '../ZohoBigin.node';

interface Call {
	method: string;
	url: string;
	body?: IDataObject;
}

const BASE = 'https://www.zohoapis.eu/bigin/v1';

function makeCtx(params: Record<string, unknown>, reply: (call: Call) => unknown) {
	const calls: Call[] = [];
	const ctx = {
		getCredentials: async () => ({ accessTokenUrl: 'https://accounts.zoho.eu/oauth/v2/token' }),
		getNode: () => ({ name: 'Zoho Bigin', type: 'x', typeVersion: 1, position: [0, 0], parameters: {}, id: '1' }),
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		helpers: {
			requestOAuth2: async (_c: string, options: Call) => {
				const call = { method: options.method, url: options.url, body: options.body };
				calls.push(call);
				return reply(call);
			},
		},
	};
	return { ctx: ctx as unknown as IExecuteFunctions, calls };
}

const CREATED = { data: [{ code: 'SUCCESS', status: 'success', message: 'record added', details: { id: '900' } }] };

describe('Bigin deal create', () => {
	it('sends a deal with no Pipeline or Contact to Bigin, which decides what its layout requires', async () => {
		const { ctx, calls } = makeCtx({ dealName: 'Website rebuild', additionalFields: {} }, () => CREATED);
		const result = await ZohoBigin.handlePipelineOperations(ctx, 'createPipeline', 0, BASE);
		expect(result).toEqual({ id: '900' });
		expect(calls).toEqual([
			{ method: 'POST', url: `${BASE}/Deals`, body: { data: [{ Deal_Name: 'Website rebuild' }] } },
		]);
	});

	const MISSING_PIPELINE = {
		data: [
			{
				code: 'MANDATORY_NOT_FOUND',
				details: { api_name: 'Pipeline' },
				message: 'required field not found',
				status: 'error',
			},
		],
	};

	it('names the field Bigin says is missing when the error comes back in a 200 body', async () => {
		const { ctx } = makeCtx({ dealName: 'Website rebuild', additionalFields: {} }, () => MISSING_PIPELINE);
		await expect(ZohoBigin.handlePipelineOperations(ctx, 'createPipeline', 0, BASE)).rejects.toThrow(
			'required field not found: Pipeline',
		);
	});

	it('names the field Bigin says is missing when the error comes back as HTTP 400', async () => {
		const { ctx } = makeCtx({ dealName: 'Website rebuild', additionalFields: {} }, () => {
			// Shape n8n's request helper raised for this 400 on the dev rig: the JSON body on `.error`.
			throw Object.assign(new Error(`400 - ${JSON.stringify(MISSING_PIPELINE)}`), {
				statusCode: 400,
				error: MISSING_PIPELINE,
			});
		});
		await expect(ZohoBigin.handlePipelineOperations(ctx, 'createPipeline', 0, BASE)).rejects.toThrow(
			'required field not found: Pipeline',
		);
	});
});
