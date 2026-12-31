import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatAutocompleteHarness } from '@angular/material/autocomplete/testing';
import { MatButtonHarness } from '@angular/material/button/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { FilterComboBoxComponent } from './filter-combo-box.component';

describe('Filter combo box', () => {
  let fixture: ComponentFixture<FilterComboBoxComponent>;
  let box: MatAutocompleteHarness;
  let chosen: (number | null)[];

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [FilterComboBoxComponent],
      providers: [provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(FilterComboBoxComponent);
    fixture.componentRef.setInput('label', 'City');
    fixture.componentRef.setInput('options', [
      { id: 1, name: 'Zürich (Switzerland)' },
      { id: 2, name: 'Paris (France)' },
      { id: 3, name: 'Lyon (France)' },
    ]);
    fixture.componentRef.setInput('value', 2);
    chosen = [];
    fixture.componentInstance.valueChange.subscribe((id) => {
      chosen.push(id);
      fixture.componentRef.setInput('value', id);
    });
    box = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatAutocompleteHarness);
  });

  const names = async () => Promise.all((await box.getOptions()).map((option) => option.getText()));
  async function leave() {
    await box.blur();
    document.body.click();
    await fixture.whenStable();
  }
  async function type(text: string) {
    await box.focus();
    await box.clear();
    await box.enterText(text);
  }

  it('shows the chosen option, and lists all of them when it is opened', async () => {
    expect(await box.getValue()).toBe('Paris (France)');
    await box.focus();
    expect(await names()).toEqual([
      'All',
      'Zürich (Switzerland)',
      'Paris (France)',
      'Lyon (France)',
    ]);
  });

  it('shortens the list while typing, without regard to accents', async () => {
    await type('zur');
    expect(await names()).toEqual(['Zürich (Switzerland)']);
    expect(chosen).toEqual([]);
    await box.selectOption({ text: /Zürich/ });
    expect(chosen).toEqual([1]);
    expect(await box.getValue()).toBe('Zürich (Switzerland)');
  });

  it('goes back to the chosen option when nothing is picked', async () => {
    await type('xyz');
    expect(await names()).toEqual(['No matches']);
    await leave();
    expect(await box.isOpen()).toBe(false);
    expect(await box.getValue()).toBe('Paris (France)');
    expect(chosen).toEqual([]);
  });

  it('removes the filter with All, the clear button or an emptied field', async () => {
    await box.focus();
    await box.selectOption({ text: 'All' });
    expect(await box.getValue()).toBe('');

    fixture.componentRef.setInput('value', 3);
    const loader = TestbedHarnessEnvironment.loader(fixture);
    await (await loader.getHarness(MatButtonHarness)).click();
    expect(await box.getValue()).toBe('');

    fixture.componentRef.setInput('value', 2);
    await box.focus();
    await box.clear();
    await leave();
    expect(chosen).toEqual([null, null, null]);
  });
});
