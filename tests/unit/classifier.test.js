import test from 'node:test';
import assert from 'node:assert/strict';
import { classify, levelOf, SKIP } from '../../src/lib/classifier.js';

const f = (o) => ({ kind: 'text', type: 'text', ...o });

// [descriptor, expected key]
const CASES = [
  // names
  [f({ label: 'First name' }), 'firstName'],
  [f({ label: 'First Name *' }), 'firstName'],
  [f({ name: 'first_name' }), 'firstName'],
  [f({ name: 'fname' }), 'firstName'],
  [f({ idAttr: 'firstName' }), 'firstName'],
  [f({ label: 'Given name' }), 'firstName'],
  [f({ name: 'ctl00$MainContent$txtFirstName' }), 'firstName'],
  [f({ label: 'Last name' }), 'lastName'],
  [f({ label: 'Surname' }), 'lastName'],
  [f({ label: 'Family name' }), 'lastName'],
  [f({ name: 'lname' }), 'lastName'],
  [f({ label: 'Middle name' }), 'middleName'],
  [f({ label: 'Full name' }), 'fullName'],
  [f({ label: 'Your name' }), 'fullName'],
  [f({ label: 'Name' }), 'fullName'],
  [f({ name: 'name' }), 'fullName'],
  [f({ label: 'Legal name' }), 'fullName'],
  [f({ label: 'Preferred name' }), 'preferredName'],
  [f({ label: 'Nickname' }), 'preferredName'],

  // contact
  [f({ label: 'Email' }), 'email'],
  [f({ label: 'E-mail address' }), 'email'],
  [f({ label: 'Confirm email' }), 'email'],
  [f({ type: 'email' }), 'email'],
  [f({ name: 'user_email' }), 'email'],
  [f({ label: 'Phone number' }), 'phone'],
  [f({ label: 'Mobile' }), 'phone'],
  [f({ type: 'tel' }), 'phone'],
  [f({ placeholder: 'Contact number' }), 'phone'],

  // address
  [f({ label: 'Street address' }), 'address.line1'],
  [f({ label: 'Address line 1' }), 'address.line1'],
  [f({ name: 'address1' }), 'address.line1'],
  [f({ label: 'Address line 2' }), 'address.line2'],
  [f({ label: 'Apt, suite, unit' }), 'address.line2'],
  [f({ label: 'City' }), 'address.city'],
  [f({ label: 'Town / City' }), 'address.city'],
  [f({ label: 'State / Province' }), 'address.state'],
  [f({ label: 'ZIP code' }), 'address.postalCode'],
  [f({ label: 'Postal code' }), 'address.postalCode'],
  [f({ name: 'postcode' }), 'address.postalCode'],
  [f({ label: 'PIN code' }), 'address.postalCode'],
  [f({ label: 'Country' }), 'address.country'],
  [f({ label: 'Country of residence' }), 'address.country'],
  [f({ label: 'Address' }), 'address.any'],
  [f({ label: 'Home address' }), 'address.any'],

  // links
  [f({ label: 'LinkedIn profile URL' }), 'link.linkedin'],
  [f({ label: 'GitHub' }), 'link.github'],
  [f({ label: 'Twitter handle' }), 'link.twitter'],
  [f({ label: 'Portfolio' }), 'link.portfolio'],
  [f({ label: 'Dribbble URL' }), 'link.portfolio'],
  [f({ label: 'Kaggle profile' }), 'link.portfolio'],
  [f({ label: 'Personal website' }), 'link.website'],
  [f({ label: 'Website' }), 'link.website'],

  // education
  [f({ label: 'School' }), 'edu.school'],
  [f({ label: 'University / College' }), 'edu.school'],
  [f({ label: 'Degree' }), 'edu.degree'],
  [f({ label: 'Field of study' }), 'edu.field'],
  [f({ label: 'Major' }), 'edu.field'],
  [f({ label: 'GPA' }), 'edu.gpa'],
  [f({ label: 'Graduation year' }), 'edu.endDate'],

  // work
  [f({ label: 'Current company' }), 'exp.company'],
  [f({ label: 'Employer' }), 'exp.company'],
  [f({ label: 'Company name' }), 'exp.company'],
  [f({ label: 'Job title' }), 'exp.title'],
  [f({ label: 'Current role' }), 'exp.title'],

  // about / misc
  [f({ label: 'Salary expectations' }), 'salaryExpectation'],
  [f({ label: 'Notice period' }), 'noticePeriod'],
  [f({ label: 'Are you legally authorized to work in the US?' }), 'workAuthorization'],
  [f({ label: 'Do you have the right to work in the UK?' }), 'workAuthorization'],
  [f({ label: 'Will you require visa sponsorship?' }), 'requiresSponsorship'],
  [f({ label: 'Date of birth' }), 'dateOfBirth'],
  [f({ label: 'DOB' }), 'dateOfBirth'],
  [f({ label: 'Gender' }), 'gender'],
  [f({ label: 'Pronouns' }), 'pronouns'],
  [f({ label: 'Nationality' }), 'nationality'],
  [f({ label: 'Country of citizenship' }), 'nationality'],
  [f({ label: 'Country of nationality' }), 'nationality'],
  [f({ label: 'Work city' }), 'exp.location'],
  [{ kind: 'textarea', label: 'Professional summary' }, 'summary'],
  [f({ label: 'Skills' }), 'skills'],
  [f({ label: 'Languages spoken' }), 'languages'],

  // protected IDs
  [f({ label: 'Passport number' }), 'id.passport'],
  [f({ label: 'Social Security Number' }), 'id.nationalId'],
  [f({ label: 'SSN' }), 'id.nationalId'],
  [f({ label: 'Tax ID' }), 'id.taxId'],
  [f({ label: 'Driver’s license number' }), 'id.driversLicense'],

  // emergency
  [f({ label: 'Emergency contact name' }), 'emergency.name'],
  [f({ label: 'Emergency contact phone' }), 'emergency.phone'],
  [f({ label: 'Relationship to emergency contact' }), 'emergency.relationship'],

  // files
  [{ kind: 'file', label: 'Resume/CV' }, 'doc.resume'],
  [{ kind: 'file', label: 'Upload your CV' }, 'doc.resume'],
  [{ kind: 'file', label: 'Cover letter' }, 'doc.coverLetter'],

  // autocomplete beats everything
  [f({ autocomplete: 'given-name', label: 'Whatever' }), 'firstName'],
  [f({ autocomplete: 'family-name' }), 'lastName'],
  [f({ autocomplete: 'section-billing shipping postal-code' }), 'address.postalCode'],
  [f({ autocomplete: 'address-level2' }), 'address.city'],
  [f({ autocomplete: 'off', label: 'Email' }), 'email'], // "off" is not a hint about the field
];

for (const [d, expected] of CASES) {
  const desc = [d.kind !== 'text' ? d.kind : '', d.label, d.name, d.idAttr, d.placeholder, d.autocomplete, d.type !== 'text' ? d.type : '']
    .filter(Boolean)
    .join(' | ');
  test(`classify: ${desc} -> ${expected}`, () => {
    assert.equal(classify(d).key, expected);
  });
}

test('classify: never fills passwords, card numbers, OTP, usernames, search', () => {
  for (const d of [
    f({ type: 'password', label: 'Password' }),
    f({ label: 'Password' }),
    f({ label: 'Confirm password' }),
    f({ label: 'Card number' }),
    f({ label: 'CVV' }),
    f({ label: 'One-time code' }),
    f({ label: 'Verification code' }),
    f({ label: 'Username' }),
    f({ name: 'q', label: 'Search' }),
    f({ autocomplete: 'cc-number' }),
    f({ autocomplete: 'one-time-code' }),
    f({ autocomplete: 'new-password' }),
    f({ label: 'Account number' }),
    f({ label: 'IBAN' }),
    f({ label: '2FA code' }),
    f({ label: 'Security question' }),
    f({ label: 'Sort code' }),
    f({ autocomplete: 'work tel-extension' }),
    f({ autocomplete: 'shipping cc-number' }),
    f({ autocomplete: 'honorific-suffix' }),
  ]) {
    assert.equal(classify(d).key, SKIP, JSON.stringify(d));
  }
});

test('classify: phone extensions and country codes do not match phone', () => {
  assert.notEqual(classify(f({ label: 'Phone extension' })).key, 'phone');
  assert.notEqual(classify(f({ label: 'Dial code' })).key, 'phone');
  assert.notEqual(classify(f({ label: 'Area code' })).key, 'phone');
});

test('classify: PIN code is a postal code, but a bare PIN is skipped', () => {
  assert.equal(classify(f({ label: 'PIN code' })).key, 'address.postalCode');
  assert.equal(classify(f({ label: 'Enter your PIN' })).key, SKIP);
});

test('classify: company-ish names do not become a person name', () => {
  for (const label of ['Company name', 'School name', 'Project name', 'Manager name', 'Reference name', 'Display name', 'Team name', 'Billing name', 'Recipient name']) {
    assert.notEqual(classify(f({ label })).key, 'fullName', label);
  }
});

test('classify: email address is email, not postal address', () => {
  assert.equal(classify(f({ label: 'Email address' })).key, 'email');
  assert.equal(classify(f({ label: 'Street address, city' })).key !== 'email', true);
});

test('classify: title select with Mr/Ms options is a name prefix', () => {
  const d = {
    kind: 'select',
    label: 'Title',
    options: [{ value: '', text: 'Select' }, { value: 'mr', text: 'Mr' }, { value: 'ms', text: 'Ms' }, { value: 'dr', text: 'Dr' }],
  };
  assert.equal(classify(d).key, 'namePrefix');
  // but a free-text "Title" is probably a job title, and only weakly
  const t = classify(f({ label: 'Title' }));
  assert.equal(t.key, 'exp.title');
  assert.ok(t.confidence <= 0.6);
});

test('classify: generic start/end dates take their meaning from the section', () => {
  assert.equal(classify(f({ label: 'Start date', section: 'Education' })).key, 'edu.startDate');
  assert.equal(classify(f({ label: 'End date', section: 'Work experience' })).key, 'exp.endDate');
  assert.equal(classify(f({ label: 'Date started', section: 'Work experience' })).key, 'exp.startDate');
  assert.equal(classify(f({ label: 'Completion date', section: 'Education' })).key, 'edu.endDate');
  const unclear = classify(f({ label: 'Start date' }));
  assert.ok(unclear.confidence <= 0.5, 'unclear section stays low confidence');
});

test('classify: date of birth parts (selects) need birth context for bare labels', () => {
  assert.equal(classify({ kind: 'select', label: 'Day', section: 'Date of birth' }).key, 'dob.day');
  assert.equal(classify({ kind: 'select', label: 'Month', nearby: 'Date of birth' }).key, 'dob.month');
  assert.equal(classify({ kind: 'select', label: 'Year', section: 'Date of birth' }).key, 'dob.year');
  assert.equal(classify({ kind: 'select', label: 'Birth year' }).key, 'dob.year');
  assert.notEqual(classify({ kind: 'select', label: 'Year' }).key, 'dob.year');
});

test('classify: custom fields match by name and aliases', () => {
  const custom = [{ id: 'c1', name: 'Frequent flyer number', aliases: 'FF number, airline miles id', value: 'X' }];
  assert.equal(classify(f({ label: 'Frequent flyer number' }), { custom }).key, 'custom:c1');
  assert.equal(classify(f({ label: 'Your airline miles ID' }), { custom }).key, 'custom:c1');
  assert.equal(classify(f({ label: 'City' }), { custom }).key, 'address.city');
});

test('classify: unknown fields stay unclassified', () => {
  assert.equal(classify(f({ label: 'Referral code' })).key, null);
  assert.equal(classify(f({ label: '' })).key, null);
});

test('confidence levels: label beats name beats nearby text', () => {
  const byLabel = classify(f({ label: 'City' })).confidence;
  const byName = classify(f({ name: 'city' })).confidence;
  const byNearby = classify(f({ nearby: 'City' })).confidence;
  assert.ok(byLabel > byName && byName > byNearby);
  assert.equal(levelOf(byLabel), 'high');
  assert.equal(levelOf(byNearby), 'low');
});
