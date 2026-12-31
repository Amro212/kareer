import { DEFAULT_PROFILE, DEFAULT_SETTINGS } from '../../../src/core/constants.js';
import { createWorkExperience, createEducation, createProject, createWorkEligibility, createLanguage } from '../../../src/core/profile.js';
import CREDITS from '../../../src/core/credits.json';

export const credits = { trial: CREDITS.trial.credits };

const profile = {
  ...DEFAULT_PROFILE,
  fullName: 'Alex Morgan', firstName: 'Alex', lastName: 'Morgan',
  email: 'alex.morgan@example.com', phone: '+1 416 555 0142', phoneCountry: 'Canada',
  city: 'Toronto', stateProvince: 'Ontario', country: 'Canada', location: 'Toronto, Ontario, Canada',
  linkedin: 'https://linkedin.com/in/alex-morgan-demo', github: 'https://github.com/alex-morgan-demo',
  workCountry: 'Canada', workAuthorization: 'Yes', sponsorshipNow: 'No', sponsorshipFuture: 'No',
  workArrangement: 'Hybrid', noticePeriod: 'Two weeks', yearsExperience: '5', educationLevel: "Bachelor's degree",
  applicantNotes: 'Keep answers plain and specific. Mention the scheduling project when reliability comes up.',
  skills: ['Python', 'TypeScript', 'PostgreSQL', 'React', 'AWS', 'Terraform'],
  workExperiences: [
    createWorkExperience({ id: 'work_harbor', title: 'Software Engineer', company: 'Harbor Transit Software', location: 'Toronto, ON', startDate: '2023-04', current: true,
      description: 'Own the shift scheduling service used by depot managers.\nMoved nightly schedule builds from one long job to small retryable steps.\nAdded tracing and alerts so the on-call engineer can find a failed step quickly.' }),
    createWorkExperience({ id: 'work_lumen', title: 'Junior Developer', company: 'Lumen Clinic Tools', location: 'Hamilton, ON', startDate: '2021-06', endDate: '2023-03',
      description: 'Built booking and reminder features in React and Python.\nWrote the import tool that replaced a manual spreadsheet process.' }),
  ],
  education: [createEducation({ id: 'edu_lakeside', institution: 'Lakeside University', degree: 'BSc', fieldOfStudy: 'Computer Science', startDate: '2017-09', endDate: '2021-04' })],
  projects: [createProject({ id: 'proj_routes', name: 'Quiet Routes', role: 'Creator', url: 'https://github.com/alex-morgan-demo/quiet-routes', startDate: '2024-02', endDate: '2024-08',
    description: 'A small map that suggests low-traffic cycling routes from open city data.' })],
  workEligibilities: [createWorkEligibility({ id: 'elig_ca', country: 'Canada', workAuthorization: 'Yes', sponsorshipNow: 'No', sponsorshipFuture: 'No' })],
  languageRecords: [createLanguage({ id: 'lang_en', language: 'English', fluent: true })],
};

export const seed = () => ({
  'kr:profile': profile,
  'kr:settings': { ...DEFAULT_SETTINGS },
  'kr:secrets': { licenseKey: 'kr_demo', trialUsed: 1 },
  'kr:ai-status': { state: 'ready', monthly: 0, purchased: 0, trial: credits.trial, total: credits.trial },
});
