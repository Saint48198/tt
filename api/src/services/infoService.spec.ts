import { infoService } from './infoService';

const answer = (query: object) =>
  jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify({ query })));
const portland = {
  name: 'Portland',
  state: 'Maine',
  country: 'United States',
  lat: 43.66,
  lng: -70.26,
};
afterEach(() => jest.restoreAllMocks());

it('follows redirects to the article at the same place', async () => {
  answer({
    redirects: [{ from: 'Portland, Maine', to: 'Portland (Maine)' }],
    pages: [
      { title: 'Portland', coordinates: [{ lat: 45.5, lon: -122.7 }] },
      { title: 'Portland (Maine)', coordinates: [{ lat: 43.7, lon: -70.3 }] },
    ],
  });
  expect(await infoService.findCityArticle(portland)).toBe('Portland (Maine)');
});

it('passes over articles about other places, disambiguation and missing pages', async () => {
  answer({
    pages: [
      { title: 'Portland, Maine', missing: true },
      { title: 'Portland, United States', pageprops: { disambiguation: '' } },
      { title: 'Portland', coordinates: [{ lat: 45.5, lon: -122.7 }] },
    ],
  });
  expect(await infoService.findCityArticle(portland)).toBeNull();
});

it('accepts an article without coordinates only when the title has the state', async () => {
  answer({ pages: [{ title: 'Portland' }] });
  expect(await infoService.findCityArticle(portland)).toBeNull();
  answer({ pages: [{ title: 'Portland, Maine' }] });
  expect(await infoService.findCityArticle(portland)).toBe('Portland, Maine');
});

describe('attraction facts', () => {
  const tower = { name: 'Tour Eiffel', lat: 48.858, lng: 2.294 };
  const reply = (body: object) => new Response(JSON.stringify(body));
  const fact = (...ids: string[]) =>
    ids.map((id) => ({ rank: 'normal', mainsnak: { datavalue: { value: { id } } } }));
  const named = (value: string) => ({ labels: { en: { value } } });
  const pages = [{ title: 'Tour Eiffel', coordinates: [{ lat: 48.86, lon: 2.29 }] }];

  it('come from the Wikidata id, with UNESCO for part of a World Heritage Site', async () => {
    const ask = jest.spyOn(global, 'fetch');
    ask.mockResolvedValueOnce(
      reply({
        entities: {
          Q1: {
            sitelinks: { enwiki: { title: 'Eiffel Tower' } },
            descriptions: { en: { value: 'tower in Paris, France' } },
            claims: { P31: fact('Q11', 'Q12'), P361: fact('Q13') },
          },
        },
      })
    );
    ask.mockResolvedValueOnce(
      reply({
        entities: {
          Q11: named('National Park of the United States'),
          Q12: named('tower'),
          Q13: { claims: { P1435: fact('Q9259') } },
        },
      })
    );
    const facts = {
      title: 'Eiffel Tower',
      types: ['unesco', 'national-park'],
      description: 'tower in Paris, France',
    };
    expect(await infoService.getAttractionFacts({ ...tower, wikidata: 'Q1' })).toEqual(facts);
    // Asked again, as when the attraction is saved, the answer is remembered.
    expect(await infoService.getAttractionFacts({ ...tower, wikidata: 'Q1' })).toEqual(facts);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('use the name at the same place without an article link, and Landmark by default', async () => {
    const ask = jest.spyOn(global, 'fetch');
    ask.mockResolvedValueOnce(reply({ entities: { Q2: { claims: { P31: fact('Q21') } } } }));
    ask.mockResolvedValueOnce(
      reply({ entities: { Q21: named('Passport to Your National Parks cancellation location') } })
    );
    ask.mockResolvedValueOnce(reply({ query: { pages } }));
    expect(await infoService.getAttractionFacts({ ...tower, wikidata: 'Q2' })).toEqual({
      title: 'Tour Eiffel',
      types: ['landmark'],
      description: undefined,
    });
  });

  it('use the name for the type when there is no Wikidata id', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('offline'));
    const facts = await infoService.getAttractionFacts({ ...tower, name: 'Elm State Park' });
    expect(facts).toEqual({ title: null, types: ['state-park'], description: undefined });
    const stadium = await infoService.getAttractionFacts({ ...tower, name: 'Elm Stadium' });
    expect(stadium.types).toEqual(['stadium']);
  });
});
