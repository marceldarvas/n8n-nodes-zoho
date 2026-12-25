// ABOUTME: The Operator choices offered in every Bigin list/search Filters row.
// ABOUTME: Checks the dropdowns only offer comparisons Bigin search performs, and that each default is offered.
import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { ZohoBigin } from '../ZohoBigin.node';

function operatorParameters(properties: unknown[]): INodeProperties[] {
	const found: INodeProperties[] = [];
	for (const property of properties as Array<INodeProperties & { values?: unknown[] }>) {
		if (property.name === 'operator' && property.type === 'options') {
			found.push(property);
		}
		if (Array.isArray(property.options)) {
			found.push(...operatorParameters(property.options as unknown[]));
		}
		if (Array.isArray(property.values)) {
			found.push(...operatorParameters(property.values));
		}
	}
	return found;
}

const operators = operatorParameters(new ZohoBigin().description.properties);
const values = (parameter: INodeProperties) =>
	(parameter.options as INodePropertyOptions[]).map((option) => option.value);

describe('Bigin filter operators', () => {
	it('finds the Filters operator dropdowns', () => {
		expect(operators.length).toBeGreaterThanOrEqual(4);
	});

	it('does not offer Contains, which Bigin search can only run as an exact match', () => {
		for (const parameter of operators) {
			expect(values(parameter)).not.toContain('contains');
		}
	});

	it('defaults each operator to a choice it offers', () => {
		for (const parameter of operators) {
			expect(values(parameter)).toContain(parameter.default);
		}
	});
});
