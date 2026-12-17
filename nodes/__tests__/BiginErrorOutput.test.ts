// ABOUTME: With Continue On Fail, a failed Bigin call must put Bigin's own error body in the output item.
// ABOUTME: The thrown error mirrors what n8n's request helper raises on a 4xx: an AxiosError with statusCode and the JSON body on .error.
import type { IDataObject, IExecuteFunctions } from 'n8n-workflow';
import { ZohoBigin } from '../ZohoBigin.node';

class AxiosError extends Error {}

function biginHttpError(status: number, body: IDataObject): Error {
	return Object.assign(new AxiosError(`${status} - ${JSON.stringify(body)}`), {
		statusCode: status,
		status,
		error: body,
		response: { headers: {}, status, statusText: 'Bad Request' },
	});
}

function makeCtx(thrown: Error, params: Record<string, unknown>) {
	const ctx = {
		getInputData: () => [{ json: {} }],
		continueOnFail: () => true,
		getCredentials: async () => ({ accessTokenUrl: 'https://accounts.zoho.eu/oauth/v2/token' }),
		getNode: () => ({ name: 'Zoho Bigin', type: 'x', typeVersion: 1, position: [0, 0], parameters: {}, id: '1' }),
		getNodeParameter: (name: string, _i: number, fallback?: unknown) => (name in params ? params[name] : fallback),
		helpers: {
			requestOAuth2: async () => {
				throw thrown;
			},
		},
	};
	return ctx as unknown as IExecuteFunctions;
}

describe('Continue On Fail output for Bigin errors', () => {
	it('a 400 with a top-level Bigin body yields its code and message in description', async () => {
		// Body Bigin returned for GET /Deals/abc on the dev org.
		const body = {
			code: 'INVALID_REQUEST',
			details: {},
			message: 'Unable to process your request. please verify whether you have entered proper method name, parameter and parameter values.',
			status: 'error',
		};
		const ctx = makeCtx(biginHttpError(400, body), { resource: 'pipeline', operation: 'getPipeline', pipelineId: 'abc' });

		const [out] = await new ZohoBigin().execute.call(ctx);

		expect(out).toHaveLength(1);
		const json = out[0].json;
		expect(Object.keys(json).sort()).toEqual(['description', 'error', 'httpCode']);
		expect(json.httpCode).toBe('400');
		expect(json.error).toBe(body.message);
		expect(JSON.parse(json.description as string)).toEqual(body);
		expect(out[0].pairedItem).toEqual({ item: 0 });
	});

	it('a 400 with a per-record data[] body yields the record code and message', async () => {
		const body = {
			data: [{ code: 'MANDATORY_NOT_FOUND', details: { api_name: 'Stage' }, message: 'required field not found', status: 'error' }],
		};
		const ctx = makeCtx(biginHttpError(400, body), { resource: 'pipeline', operation: 'getPipeline', pipelineId: 'abc' });

		const [out] = await new ZohoBigin().execute.call(ctx);

		const json = out[0].json;
		expect(json.httpCode).toBe('400');
		expect(json.error).toBe('required field not found: Stage');
		expect(JSON.parse(json.description as string)).toEqual(body);
	});
});
