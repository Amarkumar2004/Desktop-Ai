import { describe, expect, it } from 'vitest';
import { SPECIALISTS, SPECIALIST_SECTIONS, leaderOf } from '@/data/specialists';
import { composeCrew, rankSpecialists } from '../crew';
import { answerLanguage, askedSteps, departmentOf, peopleOf, phasesAfterPlan, stepsOf } from '../routing';
import { withoutLooseNumbers } from '../teamPhases';
import { planPrompt, planSchema } from '../teamPrompts';

const task = { assignedAgent: 'SUSI', specialist: null, deliverable: 'answer' } as const;

describe('where the manager sends a request', () => {
  it('sends research to SPY and a comparison to EURO, in English, Hindi and Hinglish', () => {
    for (const request of ['Do some research on tea shops', 'Chai ki dukaan ke licence ka pata karo', 'Mere liye iski research kar do', 'चाय की दुकान पर रिसर्च करो', 'दिल्ली के अच्छे कोचिंग सेंटर ढूंढो']) {
      expect(askedSteps(request), request).toEqual(['research']);
    }
    for (const request of ['Compare iPhone and Samsung', 'React vs Vue', 'In dono mein se kaunsa phone accha hai?', 'Analyse karo ki kaun sa plan sahi hai', 'इन दोनों की तुलना करो', 'इन दोनों को कंपेयर करो', 'यह डेटा एनालाइज करो']) {
      expect(askedSteps(request), request).toEqual(['analysis']);
    }
    expect(askedSteps('Pehle research karo, phir dono ko compare karo')).toEqual(['research', 'analysis']);
    expect(askedSteps('Write a birthday message for my sister')).toEqual([]);
  });

  it('follows the words of the user first, then the plan, and otherwise does both', () => {
    expect(stepsOf('Compare these two', ['research'])).toEqual(['analysis']);
    expect(stepsOf('What does a GST registration cost?', ['research'])).toEqual(['research']);
    expect(stepsOf('Write a birthday message', [])).toEqual([]);
    expect(stepsOf('What does a GST registration cost?')).toEqual(['research', 'analysis']);
  });

  it('leaves out the steps that an answer does not need, but never one of a website', () => {
    expect(phasesAfterPlan(task, ['research'])).toEqual(['plan', 'research', 'report']);
    expect(phasesAfterPlan(task, ['analysis'])).toEqual(['plan', 'analysis', 'report']);
    expect(phasesAfterPlan(task, [])).toEqual(['plan', 'report']);
    expect(phasesAfterPlan(task, ['analysis', 'research'])).toEqual(['plan', 'research', 'analysis', 'report']);
    expect(phasesAfterPlan({ ...task, deliverable: 'website' }, [])).toEqual(['plan', 'research', 'analysis', 'build', 'test']);
    expect(phasesAfterPlan({ ...task, assignedAgent: 'LEX', deliverable: 'web_tool' })).toEqual(['build', 'test']);
  });

  it('understands what a model writes for the steps', () => {
    const plan = { title: 'Tea', goal: 'Know it', deliverable: 'answer', language: 'Hindi', requirements: [{ text: 'Costs' }], research: [] };
    const steps = (value: unknown) => planSchema.parse({ ...plan, steps: value }).steps;
    expect(steps(['Research', 'SPY research'])).toEqual(['research']);
    expect(steps(['comparison'])).toEqual(['analysis']);
    expect(steps([])).toEqual([]);
    expect(steps('research')).toBeUndefined();
    expect(planSchema.parse(plan).steps).toBeUndefined();
    expect(planSchema.parse({ ...plan, department: 7 }).department).toBeUndefined();
    const { prompt } = planPrompt('Tea', { mustBuild: false, mustAnswer: false });
    for (const title of Object.values(SPECIALIST_SECTIONS)) expect(prompt).toContain(title);
  });
});

describe('departments', () => {
  it('knows the department by its name', () => {
    expect(departmentOf('How do I save tax?', 'Finance')).toBe('finance');
    expect(departmentOf('How do I save tax?', 'the finance department'.replace('the ', ''))).toBe('finance');
    expect(departmentOf('Boxes for my shop', 'Business & more')).toBe('specialized');
    expect(departmentOf('How do I save tax?', 'Astrology')).toBeNull();
    expect(departmentOf('How do I save tax?')).toBeNull();
  });

  it('gives a logo or a poster to the designers, but not a website that has a logo', () => {
    for (const request of ['Mere cafe ke liye ek logo banao', 'Design a poster for Diwali', 'शादी का कार्ड बनाओ', 'मेरी दुकान का पोस्टर बनाओ']) expect(departmentOf(request, 'Engineering'), request).toBe('design');
    expect(departmentOf('A website for my cafe with a logo at the top', 'Engineering')).toBe('engineering');
    const crew = composeCrew({ deliverable: 'website', tasks: ['research', 'design', 'advice', 'build', 'review'], size: 'small', about: 'Logo for a cafe', department: 'design', person: null });
    const builders = crew.filter((member) => member.task === 'build').map((member) => member.person.section);
    expect(builders).toEqual(['design', 'design', 'design']);
  });

  it('lets somebody of the department write the answer, for every department', () => {
    for (const section of Object.keys(SPECIALIST_SECTIONS) as Array<keyof typeof SPECIALIST_SECTIONS>) {
      const crew = composeCrew({ deliverable: 'answer', tasks: ['research', 'design', 'answer'], size: 'small', about: 'A question that names no field', department: section, person: null });
      expect(crew.find((member) => member.task === 'answer')?.person.section, section).toBe(section);
      expect(crew).toHaveLength(7);
    }
    const tax = composeCrew({ deliverable: 'answer', tasks: ['answer'], size: 'small', about: 'How much GST is on sweets?', department: 'finance', person: null });
    expect(tax[0].person.id).toBe('tax-strategist');
  });

  it('asks the leader when nobody fits better', () => {
    expect(peopleOf('design', [])[0]).toBe(leaderOf('design'));
    const ranked = rankSpecialists('logo and brand', SPECIALISTS.length);
    expect(peopleOf('design', ranked)[0].section).toBe('design');
    expect(new Set(peopleOf('design', ranked)).size).toBe(SPECIALISTS.filter((person) => person.section === 'design').length);
  });
});

describe('the answer', () => {
  it('comes in the language of the question, whatever the plan says', () => {
    for (const request of ['Electric scooter aur petrol scooter mein se kaun sa behtar hai?', 'iPhone vs Samsung compare karo', 'Meri chai ki dukaan ke liye ek logo design karo']) {
      expect(answerLanguage(request, 'English'), request).toContain('Hinglish');
    }
    expect(answerLanguage('मेरी दुकान के लिए सबसे अच्छा UPI app कौन सा है?', 'English')).toContain('Devanagari');
    for (const request of ['Which electric scooter is best for 30 km a day?', 'Compare the Karo and Meri brands for a small shop in Pune please', 'Sharma Chai needs a slogan']) {
      expect(answerLanguage(request, 'English'), request).toBe('English');
    }
    expect(answerLanguage('Mujhe iska jawab English mein chahiye', 'English')).toBe('English');
    expect(answerLanguage('Diese zwei vergleichen', 'German')).toBe('German');
  });

  it('has no numbers that point to nothing', () => {
    expect(withoutLooseNumbers('It goes 50 km [1]. Some say 35 km.[2, 9] Read [the test](https://a.b) or [3](https://c.d).')).toBe('It goes 50 km. Some say 35 km. Read [the test](https://a.b) or [3](https://c.d).');
    const code = 'Take `list = [1]` or list[0].\n```js\nconst a = [1];\n```\nOption [A] is best.';
    expect(withoutLooseNumbers(code)).toBe(code);
  });
});
