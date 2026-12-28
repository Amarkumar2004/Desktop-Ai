import { describe, expect, it } from 'vitest';
import { parseSpokenTask } from '../spokenTask';

describe('parseSpokenTask', () => {
  it.each([
    // English
    ['create a task to write a poem about the sea', 'SUSI', 'Write a poem about the sea'],
    ['Hey Susi, please create a new task: buy milk.', 'SUSI', 'Buy milk'],
    ['give LEX a task to build a calculator', 'LEX', 'Build a calculator'],
    ['Give Lex the task of building a photo gallery', 'LEX', 'Building a photo gallery'],
    ['give a task to SPY: find the best habit trackers', 'SPY', 'Find the best habit trackers'],
    ['create a task for EURO to compare three phone plans', 'EURO', 'Compare three phone plans'],
    ['assign the research agent a job: cheap flights to Goa', 'SPY', 'Cheap flights to Goa'],
    ['create a task manager app with colours', 'SUSI', 'Create a task manager app with colours'],
    ['create a task for research on laptops', 'SUSI', 'Research on laptops'],
    ['task add Restaurant website', 'SUSI', 'Restaurant website'],
    // Hinglish
    ['LEX ko task do ek calculator banao', 'LEX', 'Ek calculator banao'],
    ['SUSI, LEX ko ek naya task de do: tic tac toe game banao', 'LEX', 'Tic tac toe game banao'],
    ['SPY ko kaam do ki best habit tracker apps dhundho', 'SPY', 'Best habit tracker apps dhundho'],
    ['ek task banao restaurant ki website jisme menu aur contact page ho', 'SUSI', 'Restaurant ki website jisme menu aur contact page ho'],
    ['LEX ke liye task banao: snake game', 'LEX', 'Snake game'],
    ['LEX ko calculator banane ka task do', 'LEX', 'Calculator banane'],
    ['LEX ko calculator banane ka task do, jisme history bhi ho', 'LEX', 'Calculator banane, jisme history bhi ho'],
    ['calculator banane ka task LEX ko do', 'LEX', 'Calculator banane'],
    ['research agent ko task do sabse saste laptop dhundho', 'SPY', 'Sabse saste laptop dhundho'],
    ['homework ka task add karo', 'SUSI', 'Homework'],
    ['homework task list mein add karo', 'SUSI', 'Homework'],
    ['mujhe ek task banana hai jisme shaadi ka budget ban jaye', 'SUSI', 'Jisme shaadi ka budget ban jaye'],
    ['team ko task do ek portfolio website', 'SUSI', 'Ek portfolio website'],
    ['SUSI ko task do ek portfolio website', 'SUSI', 'Ek portfolio website'],
    ['SPY ko bolo research kare: students ke liye sabse achhe free notes apps', 'SPY', 'Research kare: students ke liye sabse achhe free notes apps'],
    ['LEX se kaho ki ek calculator bana de', 'LEX', 'Ek calculator bana de'],
    ['Susi, research agent ko bol do saste laptop dhundhe', 'SPY', 'Saste laptop dhundhe'],
    ['team ko bolo ek portfolio website banaye', 'SUSI', 'Ek portfolio website banaye'],
    ['tell LEX to build a snake game', 'LEX', 'Build a snake game'],
    ['Can you ask EURO to compare three phone plans', 'EURO', 'Compare three phone plans'],
    ['LEX, ek calculator banao', 'LEX', 'Ek calculator banao'],
    // Hindi
    ['स्पाई को बोलो रिसर्च करे सबसे सस्ते लैपटॉप', 'SPY', 'रिसर्च करे सबसे सस्ते लैपटॉप'],
    ['लेक्स से कहो कि एक कैलकुलेटर बनाए', 'LEX', 'एक कैलकुलेटर बनाए'],
    ['लेक्स को टास्क दो एक कैलकुलेटर बनाओ', 'LEX', 'एक कैलकुलेटर बनाओ'],
    ['स्पाई को टास्क दो कि सबसे अच्छे हैबिट ट्रैकर ढूंढे।', 'SPY', 'सबसे अच्छे हैबिट ट्रैकर ढूंढे'],
    ['यूरो को तीन मोबाइल प्लान की तुलना का टास्क दो', 'EURO', 'तीन मोबाइल प्लान की तुलना'],
    ['सूसी, डेवलपर को काम दे दो एक स्नेक गेम बनाए', 'LEX', 'एक स्नेक गेम बनाए'],
    ['एक टास्क बनाओ रेस्टोरेंट की वेबसाइट जिसमें मेनू और कॉन्टैक्ट पेज हो', 'SUSI', 'रेस्टोरेंट की वेबसाइट जिसमें मेनू और कॉन्टैक्ट पेज हो'],
    ['मुझे लेक्स को टास्क देना है कि एक घड़ी बनाए', 'LEX', 'एक घड़ी बनाए'],
    ['नया टास्क दूध लाना है', 'SUSI', 'दूध लाना है'],
  ])('%s', (said, agent, text) => {
    expect(parseSpokenTask(said)).toEqual({ agent, text });
  });

  it.each(['create a task', 'ek naya task banao', 'LEX ko ye task do', 'give LEX a task', 'टास्क बनाओ', 'task add karna hai kya'])(
    'asks what to do after "%s"', (said) => expect(parseSpokenTask(said)?.text).toBe(''),
  );

  it.each([
    'How do I create a task?',
    'What is a task?',
    'task kaise banaye',
    'naya task kaise banaye',
    'टास्क कैसे बनाते हैं',
    'kya LEX ko task do bolna padta hai',
    'task mat banao',
    'LEX ko task mat do',
    'LEX ko task do mat',
    'tasks tab kholo',
    'task manager kholo',
    'task complete karo',
    'mera task delete karo',
    'LEX ka task kitna hua',
    'LEX kya kar raha hai',
    'LEX ko bolo ruk jaye',
    'LEX se bolo mat kare',
    'SPY ko bolo kya chal raha hai',
    'tell SPY to stop',
    'ask LEX what is going on',
    'LEX, kya kar rahe ho',
    'LEX, thank you so much',
    'LEX, ho gaya kaam?',
    'SUSI ko bolo gaana chalaye',
    'tell SUSI to play some music',
    'लेक्स को बोलो रुक जाए',
    'open chrome and play music',
    'mujhe ek task do',
    'काम बहुत है आज',
    '',
  ])('leaves "%s" alone', (said) => expect(parseSpokenTask(said)).toBeNull());

  it('stays quick with a very long text', () => {
    const started = performance.now();
    parseSpokenTask(`${'ek website ka naya task ko do aur '.repeat(1_200)}khatam`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
