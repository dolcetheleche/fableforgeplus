import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'jotai';
import { SearchBar } from '../SearchBar';
import { searchQueryAtom, sortOrderAtom } from '@/stores/registries';
import { useAtom } from 'jotai';

// A helper component to observe atom states during the test
function StateObserver() {
    const [query] = useAtom(searchQueryAtom);
    const [sortOrder] = useAtom(sortOrderAtom);
    return (
        <div data-testid="state-observer">
            <span data-testid="query-value">{query}</span>
            <span data-testid="sort-value">{sortOrder}</span>
        </div>
    );
}

describe('SearchBar Component', () => {
    it('renders input and buttons', () => {
        render(
            <Provider>
                <SearchBar />
            </Provider>
        );

        expect(screen.getByPlaceholderText('Search by name, code or collection...')).toBeInTheDocument();
        expect(screen.getByRole('group', { name: 'Sort' })).toBeInTheDocument();
    });

    it('updates search query on input', async () => {
        const user = userEvent.setup();
        render(
            <Provider>
                <SearchBar />
                <StateObserver />
            </Provider>
        );

        const input = screen.getByPlaceholderText('Search by name, code or collection...');
        await user.type(input, 'test query');

        expect(input).toHaveValue('test query');
        expect(screen.getByTestId('query-value')).toHaveTextContent('test query');
    });

    it('sorts with the chips, by code unless chosen otherwise', async () => {
        const user = userEvent.setup();
        render(
            <Provider>
                <SearchBar />
                <StateObserver />
            </Provider>
        );

        expect(screen.getByTestId('sort-value')).toHaveTextContent('code');
        await user.click(screen.getByRole('button', { name: 'Z → A' }));
        expect(screen.getByTestId('sort-value')).toHaveTextContent('name-desc');
        await user.click(screen.getByRole('button', { name: 'Newest' }));
        expect(screen.getByTestId('sort-value')).toHaveTextContent('date-desc');
    });
});
